import { randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import { rmSync } from 'fs';
import * as os from 'os';
import * as path from 'path';

let tmpDir: string | null = null;

const BOM = '\uFEFF';

export interface TempFiles {
  id: string;
  paramsPath: string;
  scriptPath: string;
  /** macOS: AppleScript (.scpt) / Windows: PowerShell (.ps1) */
  runnerPath: string;
  resultPath: string;
}

export async function ensureTmpDir(): Promise<void> {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'illustrator-mcp-'));
}

export function createTempFiles(): TempFiles {
  if (!tmpDir) throw new Error('Temp directory not initialized. Call ensureTmpDir() first.');
  const id = randomUUID();
  const ext = process.platform === 'win32' ? 'ps1' : 'scpt';
  return {
    id,
    paramsPath: path.join(tmpDir, `params-${id}.json`),
    scriptPath: path.join(tmpDir, `script-${id}.jsx`),
    runnerPath: path.join(tmpDir, `run-${id}.${ext}`),
    resultPath: path.join(tmpDir, `result-${id}.json`),
  };
}

/**
 * ES3 の ExtendScript は文字列リテラル内の生の U+2028 / U+2029 を行終端子とみなし
 * SyntaxError になる（実機確認済み。Word / PDF からのコピペで混入する）ため \u エスケープする。
 * ZWNJ / ZWJ（U+200C / U+200D）は eval がエラーなしで取り除く（実機確認済み）。シンハラ文字などの
 * 結合の指示が失われて字形が崩れるため、同じくエスケープする。
 */
export function toJsxSafeJson(value: unknown): string {
  return JSON.stringify(value).replace(
    /[\u200C\u200D\u2028\u2029]/g,
    (c) => '\\u' + c.charCodeAt(0).toString(16),
  );
}

export async function writeParams(paramsPath: string, params: unknown): Promise<void> {
  await fs.writeFile(paramsPath, toJsxSafeJson(params ?? {}), 'utf-8');
}

export async function writeJsx(scriptPath: string, jsxCode: string): Promise<void> {
  await fs.writeFile(scriptPath, BOM + jsxCode, 'utf-8');
}

/**
 * AppleScript の Apple Event 既定タイムアウトは 120 秒で、超えると
 * 「AppleEvent timed out (-1712)」になる。tell ブロックを with timeout で
 * 包まないと ILLUSTRATOR_MCP_TIMEOUT_NORMAL / _HEAVY を 120 秒以上にしても
 * 効かない（実測: フォント 2000 以上の環境では初回のテキスト生成が 120 秒を超える）。
 * execFile 側の制限より長く取り、先に execFile のタイムアウトを発火させて
 * 分かりやすいメッセージを返す。
 */
const APPLE_EVENT_TIMEOUT_MARGIN_SEC = 60;

export function appleEventTimeoutSeconds(timeoutMs: number): number {
  return Math.ceil(timeoutMs / 1000) + APPLE_EVENT_TIMEOUT_MARGIN_SEC;
}

/** macOS 用 AppleScript 生成 */
export async function writeAppleScript(
  scptPath: string,
  scriptPath: string,
  options?: { activate?: boolean; appPath?: string; timeoutMs?: number },
): Promise<void> {
  const escaped = scriptPath.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const activateLine = options?.activate ? '\n  activate' : '';
  const jsxLine = `  do javascript of file "${escaped}"`;

  let script: string;
  if (options?.appPath) {
    // appPath 指定時: フルパスで tell して特定バージョンに接続
    // 複数バージョン同時起動時でも正しいバージョンに接続できる
    const appPathEscaped = options.appPath.replace(/"/g, '\\"');
    script = [
      `tell application "${appPathEscaped}"${activateLine}`,
      jsxLine,
      'end tell',
    ].join('\n');
  } else {
    // デフォルト: 通常の接続
    script = [
      `tell application "Adobe Illustrator"${activateLine}`,
      jsxLine,
      'end tell',
    ].join('\n');
  }

  const timeoutMs = options?.timeoutMs;
  if (typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0) {
    script = [
      `with timeout of ${appleEventTimeoutSeconds(timeoutMs)} seconds`,
      script,
      'end timeout',
    ].join('\n');
  }

  await fs.writeFile(scptPath, script, 'utf-8');
}

/** Windows 用 PowerShell スクリプト生成 */
export async function writePowerShellScript(
  ps1Path: string,
  scriptPath: string,
  options?: { activate?: boolean; appPath?: string },
): Promise<void> {
  // ExtendScript の File() はスラッシュ区切りを要求
  const jsxPathForward = scriptPath.replace(/\\/g, '/');
  const jsxPathEscaped = jsxPathForward.replace(/'/g, "\\'");

  // appPath 指定時: 起動済みイラレがなければ指定バージョンを起動
  // COM はバージョン別 ProgID がないため、複数バージョン同時起動時の切り替えは不可
  const launchLines = options?.appPath
    ? [
      '  # 起動済みの Illustrator があればそちらを優先',
      '  if (-not (Get-Process -Name "Illustrator" -ErrorAction SilentlyContinue)) {',
      `    Start-Process "${options.appPath.replace(/"/g, '`"')}"`,
      '    Start-Sleep -Seconds 5',
      '  }',
    ]
    : [];

  // Illustrator 2026+ では COM の Visible プロパティが read-only のため、
  // フォアグラウンド化には WScript.Shell の AppActivate を使う
  const activateLines = options?.activate
    ? [
      '  try {',
      '    $wsh = New-Object -ComObject "WScript.Shell"',
      '    $wsh.AppActivate("Adobe Illustrator") | Out-Null',
      '  } catch {}',
    ]
    : [];

  const lines = [
    'try {',
    ...launchLines,
    '  $ai = New-Object -ComObject "Illustrator.Application" -ErrorAction Stop',
    ...activateLines,
    `  $ai.DoJavaScript("$.evalFile(new File('${jsxPathEscaped}'))")`,
    '} catch {',
    '  Write-Error "Illustrator COM automation failed: $_"',
    '  exit 1',
    '}',
  ];
  await fs.writeFile(ps1Path, lines.join('\n'), 'utf-8');
}

export async function readResult(resultPath: string): Promise<unknown> {
  const raw = await fs.readFile(resultPath, 'utf-8');
  return JSON.parse(raw.replace(/^\uFEFF/, ''));
}

export async function cleanupTempFiles(files: TempFiles): Promise<void> {
  const paths = [
    files.paramsPath,
    files.scriptPath,
    files.runnerPath,
    files.resultPath,
  ];
  const results = await Promise.allSettled(paths.map((p) => fs.unlink(p)));
  results.forEach((result, index) => {
    if (result.status === 'rejected' && !isIgnorableCleanupError(result.reason)) {
      console.warn('Failed to clean up temp file:', paths[index], result.reason);
    }
  });
}

export function cleanupTmpDirSync(): void {
  if (!tmpDir) return;
  try {
    rmSync(tmpDir, { recursive: true, force: true });
  } catch (e) {
    console.warn('Failed to clean up temp directory:', tmpDir, e);
  }
}

function isIgnorableCleanupError(error: unknown): boolean {
  return (
    typeof error === 'object'
    && error !== null
    && 'code' in error
    && error.code === 'ENOENT'
  );
}
