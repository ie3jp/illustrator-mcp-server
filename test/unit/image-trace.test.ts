import { describe, it, expect, vi } from 'vitest';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const captured = vi.hoisted(() => ({ code: '', params: {} as Record<string, unknown>, calls: 0 }));
vi.mock('../../src/executor/jsx-runner.js', () => {
  const run = async (code: string, params: Record<string, unknown>) => {
    captured.code = code; captured.params = params; captured.calls++;
    return { success: true };
  };
  return { executeJsx: run, executeJsxHeavy: run };
});
import { z } from 'zod';
import { register as registerTrace } from '../../src/tools/modify/image-trace.js';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const common = readFileSync(new URL('../../src/jsx/helpers/common.jsx', import.meta.url), 'utf8');
const noteHelpers = common.slice(common.indexOf('function _findNoteMetaTag'), common.indexOf('// note へ書き込み'));
const nsLine = common.match(/^var NOTE_META_NAMESPACE.*$/m)![0];
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

async function prepare(register: (s: Any) => void, args: Any) {
  let schema: Any; let handler: Any;
  register({ registerTool: (_n: string, c: Any, h: Any) => { schema = z.object(c.inputSchema); handler = h; } });
  return handler(schema.parse(args));
}

function context(app: Any, items: Record<string, Any>, out: Any): Any {
  return {
    app, PARAMS_PATH: '', RESULT_PATH: '',
    preflightChecks: () => null, readParamsFile: () => captured.params,
    writeResultFile: (_p: string, r: Any) => { out.result = r; },
    findItemByUUID: (u: string) => items[u] ?? null,
    isItemEffectivelyLocked: (i: Any) => i.locked === true,
    isItemEffectivelyVisible: (i: Any) => i.hidden !== true,
    ensureUUID: (i: Any) => (i.uuid ??= 'new-uuid'), verifyItemDefault: () => ({}),
    extractUUIDFromNote: (n: string) => (/^[0-9a-f-]{36}/.test(n) ? n.slice(0, 36) : null),
    ElementPlacement: { PLACEBEFORE: 'before', PLACEATEND: 'end' },
    BlendModes: { NORMAL: 'normal' }, DocumentColorSpace: { CMYK: 'cmyk', RGB: 'rgb' },
    SaveOptions: { DONOTSAVECHANGES: 'no' },
  };
}
async function run(register: (s: Any) => void, args: Any, items: Record<string, Any>, app: Any) {
  await prepare(register, args);
  const out: Any = {};
  vm.runInNewContext(`${nsLine}\n${noteHelpers}\n${captured.code}`, context(app, items, out));
  return out.result;
}

describe('image_trace', () => {
  function image(paths: number, props: Any = {}) {
    const item: Any = { typename: 'RasterItem', name: 'pic', note: A, removed: false, remove() { this.removed = true; }, ...props };
    const group: Any = { typename: 'GroupItem', name: '', note: '' };
    const trace: Any = {
      removed: false, remove() { this.removed = true; },
      tracing: { tracingOptions: { loadFromPreset: vi.fn() }, pathCount: paths, anchorCount: 9, expandTracing: () => group },
    };
    item.duplicate = vi.fn(() => ({ trace: () => trace }));
    return { item, group, trace };
  }
  const app = { tracingPresetsList: ['[Default]', '6 Colors'], activeDocument: {}, redraw() {} };
  const go = (item: Any, args: Any = {}) => run(registerTrace, { uuid: A, preset: '6 Colors', ...args }, { [A]: item }, app);

  it('複製をトレースし、元の画像は既定で隠すだけ', async () => {
    const { item, group } = image(12);
    const r = await go(item, { max_colors: 4 });
    expect(r).toMatchObject({ success: true, pathCount: 12 });
    expect(item.hidden).toBe(true);
    expect(item.removed).toBe(false);
    expect(group.name).toBe('pic Traced');
  });

  it('パスが多すぎる・空の結果は複製を消して元のまま', async () => {
    for (const n of [0, 500]) {
      const { item, trace } = image(n);
      expect((await go(item, { max_paths: 100 })).error).toBe(true);
      expect(trace.removed).toBe(true);
      expect(item.hidden).toBeUndefined();
    }
  });

  it('画像以外・未知のプリセットは複製する前に断り、角かっこなしの名前は受け付ける', async () => {
    const { item } = image(5);
    expect((await go(item, { preset: 'x' })).availablePresets).toContain('6 Colors');
    expect(item.duplicate).not.toHaveBeenCalled();
    expect((await go({ ...item, typename: 'PathItem' })).message).toContain('Not an image');
    expect((await go(item, { preset: 'Default' })).preset).toBe('[Default]');
  });
});
