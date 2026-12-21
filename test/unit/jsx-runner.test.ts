import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  cleanupTempFiles: vi.fn(),
  createTempFiles: vi.fn(() => ({
    id: 'test',
    paramsPath: '/tmp/params.json',
    scriptPath: '/tmp/script.jsx',
    runnerPath: '/tmp/run.scpt',
    resultPath: '/tmp/result.json',
  })),
  execFile: vi.fn(),
  readResult: vi.fn(),
  writeAppleScript: vi.fn(),
  writeJsx: vi.fn(),
  writeParams: vi.fn(),
  writePowerShellScript: vi.fn(),
}));

vi.mock('child_process', () => ({
  execFile: mocks.execFile,
}));

vi.mock('../../src/executor/file-transport.js', () => ({
  cleanupTempFiles: mocks.cleanupTempFiles,
  createTempFiles: mocks.createTempFiles,
  readResult: mocks.readResult,
  writeAppleScript: mocks.writeAppleScript,
  writeJsx: mocks.writeJsx,
  writeParams: mocks.writeParams,
  writePowerShellScript: mocks.writePowerShellScript,
}));

import { executeJsx, executeJsxHeavy } from '../../src/executor/jsx-runner.js';

describe('JSX runner result validation and heavy options', () => {
  beforeEach(() => {
    process.env['ILLUSTRATOR_MCP_TRANSPORT'] = 'osascript';
    vi.clearAllMocks();
    mocks.execFile.mockImplementation(
      (_file: string, _args: string[], _options: unknown, callback: (...args: unknown[]) => void) => {
        callback(null, '', '');
      },
    );
    mocks.readResult.mockResolvedValue({ success: true });
  });

  it('エラー結果のメッセージに全 warnings を含める', async () => {
    mocks.readResult.mockResolvedValue({
      error: true,
      message: 'Export failed',
      line: 42,
      warnings: ['first warning', 'second warning'],
    });

    await expect(executeJsx('var x = 1;', {})).rejects.toThrow(
      'Export failed (JSX line 42) Warnings: first warning | second warning',
    );
  });

  it('executeJsxHeavy は60秒タイムアウトと activate を実トランスポートへ渡す', async () => {
    await executeJsxHeavy('var x = 1;', { value: 1 }, { activate: true });

    expect(mocks.writeAppleScript).toHaveBeenCalledWith(
      '/tmp/run.scpt',
      '/tmp/script.jsx',
      // AppleScript 側の with timeout を execFile のタイムアウトから作るため timeoutMs も渡す
      { activate: true, appPath: undefined, timeoutMs: 60_000 },
    );
    expect(mocks.execFile).toHaveBeenCalledWith(
      'osascript',
      ['/tmp/run.scpt'],
      { timeout: 60_000 },
      expect.any(Function),
    );
  });
});

describe('警告ダイアログの抑止（issue #66）', () => {
  /** 組み立てた JSX を fake の app で評価し、実行中と実行後の userInteractionLevel を返す */
  async function runBuilt(toolScript: string, initial = 'USER_SETTING') {
    await executeJsx(toolScript, {});
    const jsx = mocks.writeJsx.mock.calls[0][1] as string;
    const app = { userInteractionLevel: initial };
    const seen: string[] = [];
    let thrown: unknown;
    try {
      new Function('app', 'UserInteractionLevel', 'seen', jsx)(
        app, { DONTDISPLAYALERTS: 'DONTDISPLAYALERTS' }, seen,
      );
    } catch (e) {
      thrown = e;
    }
    return { seen, after: app.userInteractionLevel, thrown };
  }

  beforeEach(() => {
    process.env['ILLUSTRATOR_MCP_TRANSPORT'] = 'osascript';
    vi.clearAllMocks();
    mocks.execFile.mockImplementation(
      (_file: string, _args: string[], _options: unknown, callback: (...args: unknown[]) => void) => {
        callback(null, '', '');
      },
    );
    mocks.readResult.mockResolvedValue({ success: true });
  });

  it('ツールの実行中だけ DONTDISPLAYALERTS にし、終わったら元の設定に戻す', async () => {
    const r = await runBuilt('function level() { return app.userInteractionLevel; }\nseen.push(level());');
    expect(r.thrown).toBeUndefined();
    expect(r.seen).toEqual(['DONTDISPLAYALERTS']);
    expect(r.after).toBe('USER_SETTING');
  });

  it('ツールが途中で return しても元の設定に戻す', async () => {
    const r = await runBuilt('seen.push("before"); if (true) return; seen.push("after");');
    expect(r.seen).toEqual(['before']);
    expect(r.after).toBe('USER_SETTING');
  });

  it('もともと DONTDISPLAYALERTS なら、そのまま残す（入れ子で実行されたときの内側もこの形）', async () => {
    const r = await runBuilt('seen.push(app.userInteractionLevel);', 'DONTDISPLAYALERTS');
    expect(r.seen).toEqual(['DONTDISPLAYALERTS']);
    expect(r.after).toBe('DONTDISPLAYALERTS');
  });

  it('ツールが例外を投げても元の設定に戻し、例外は握りつぶさない', async () => {
    const r = await runBuilt('throw new Error("boom");');
    expect((r.thrown as Error).message).toBe('boom');
    expect(r.after).toBe('USER_SETTING');
  });
});
