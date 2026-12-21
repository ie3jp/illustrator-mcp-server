import { execFile } from 'child_process';
import type { ExecFileException } from 'child_process';
import * as fs from 'fs/promises';
import { existsSync } from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import pLimit from 'p-limit';
import {
  createTempFiles,
  writeParams,
  writeJsx,
  writeAppleScript,
  writePowerShellScript,
  readResult,
  cleanupTempFiles,
} from './file-transport.js';

// Illustrator はシングルスレッド — JSX 実行を直列化
const jsxLimit = pLimit(1);

// 実行中の JSX を追跡（グレースフルシャットダウン用）
let pendingCount = 0;
let pendingResolvers: Array<() => void> = [];

// ─── トランスポート選択 ───────────────────────────────────────────────────────
//
//  ILLUSTRATOR_MCP_TRANSPORT=osascript → macOS AppleScript (macOS 強制)
//  未設定:
//    darwin  → osascript
//    win32   → PowerShell COM
//
export type Transport = 'osascript' | 'powershell';

export function resolveTransport(
  platform: string = process.platform,
  envVar: string | undefined = process.env['ILLUSTRATOR_MCP_TRANSPORT'],
): Transport {
  if (envVar === 'osascript') return 'osascript';
  if (envVar === 'powershell') return 'powershell';
  if (platform === 'darwin') return 'osascript';
  if (platform === 'win32') return 'powershell';
  throw new Error(`Unsupported platform: ${platform}. Only macOS and Windows are supported.`);
}

// 遅延初期化: テスト環境 (Linux CI) ではモジュール読み込み時に throw しないようにする
let _transport: Transport | null = null;
function getTransport(): Transport {
  if (!_transport) _transport = resolveTransport();
  return _transport;
}

// ─── アプリパス解決 ─────────────────────────────────────────────────────────
//
//  会話で set_illustrator_version ツールを使ってバージョンを指定すると、
//  そのセッション中は指定バージョンの Illustrator に接続する。
//  未指定時はデフォルトの "Adobe Illustrator" に接続。
//
//  macOS: フルパスで tell するため、複数バージョン同時起動時も正しく接続。
//  Windows: COM ProgID にバージョン区別がないため、複数同時起動時の切り替えは不可。
//

/**
 * バージョン番号（例: "2025"）からアプリのフルパスを解決する。
 */
export function resolveVersionToPath(
  version: string,
  platform: string = process.platform,
): string {
  if (platform === 'darwin') {
    return `/Applications/Adobe Illustrator ${version}/Adobe Illustrator.app`;
  }
  if (platform === 'win32') {
    return `C:\\Program Files\\Adobe\\Adobe Illustrator ${version}\\Support Files\\Contents\\Windows\\Illustrator.exe`;
  }
  throw new Error(`Unsupported platform: ${platform}`);
}

// セッション中のアプリパス（set_illustrator_version で設定）
let _sessionAppPath: string | undefined;

/**
 * セッションのアプリパスを設定する。
 * version が指定された場合はパスに変換、undefined で解除。
 */
export function setAppVersion(version: string | undefined, platform?: string): void {
  _sessionAppPath = version ? resolveVersionToPath(version, platform) : undefined;
}

/**
 * セッションのアプリパスを取得する。
 */
export function getAppPath(): string | undefined {
  return _sessionAppPath;
}

/**
 * 現在設定されているバージョン情報を返す（ステータス表示用）。
 */
export function getAppVersion(): string | undefined {
  if (!_sessionAppPath) return undefined;
  const match = _sessionAppPath.match(/Illustrator (\d{4})/);
  return match ? match[1] : undefined;
}

/**
 * 実行中の JSX がすべて完了するまで待機する（シャットダウン用）
 */
export function waitForPendingExecutions(): Promise<void> {
  if (pendingCount === 0) return Promise.resolve();
  return new Promise<void>((resolve) => {
    pendingResolvers.push(resolve);
  });
}

// ESM (dist/executor/jsx-runner.js) → ../jsx/helpers/common.jsx
// CJS bundle (dist/bundle.cjs)     → ./jsx/helpers/common.jsx
const __dir = path.dirname(fileURLToPath(import.meta.url));
const _esmCandidate = path.resolve(__dir, '../jsx/helpers/common.jsx');
const _cjsCandidate = path.resolve(__dir, 'jsx/helpers/common.jsx');
const JSX_HELPERS_PATH = existsSync(_esmCandidate) ? _esmCandidate : _cjsCandidate;

// helpers ファイルをメモリにキャッシュ（毎回のディスク読み込みを排除）
let _helpersCache: string | null = null;
async function getHelpers(): Promise<string> {
  if (!_helpersCache) {
    _helpersCache = await fs.readFile(JSX_HELPERS_PATH, 'utf-8');
  }
  return _helpersCache;
}

// ─── タイムアウト設定（ms）─────────────────────────────────────────────────────
//
//  ILLUSTRATOR_MCP_TIMEOUT_NORMAL / _HEAVY で上書きできる（巨大ドキュメント向け）。
//  値はサーバ起動時に一度だけ読む。
//

// setTimeout は 2^31-1 ms を超えると 1ms に丸められ、即タイムアウトになる
const TIMEOUT_MAX = 2_147_483_647;

/** 正の 10 進整数（ms）のみ採用し、それ以外は既定値 */
export function resolveTimeout(envVar: string | undefined, defaultMs: number): number {
  if (envVar === undefined) return defaultMs;
  const trimmed = envVar.trim();
  if (!/^\d+$/.test(trimmed)) return defaultMs;
  const parsed = Number(trimmed);
  if (parsed <= 0 || parsed > TIMEOUT_MAX) return defaultMs;
  return parsed;
}

export const TIMEOUT_NORMAL = resolveTimeout(process.env['ILLUSTRATOR_MCP_TIMEOUT_NORMAL'], 30_000);
export const TIMEOUT_HEAVY = resolveTimeout(process.env['ILLUSTRATOR_MCP_TIMEOUT_HEAVY'], 60_000);

export interface JsxResult {
  error?: boolean;
  message?: string;
  line?: number;
  warnings?: unknown[];
  [key: string]: unknown;
}

/**
 * osascript / PowerShell COM 用 JSX ビルダー（ファイルベース I/O）
 *
 * ツール本体は警告ダイアログを止めた状態（DONTDISPLAYALERTS）で実行し、終わったら元の設定に戻す。
 * 既定の DISPLAYALERTS のままだと、macOS で Illustrator が背面にあるとき save / saveAs / close /
 * テキスト作成が止まり、後続の呼び出しも待たされる（issue #66。2026 / 30.8.1 で実測）。
 * saveAs と close は aeInteractWithUser（アプリが前面に来るまで待つ API）での停止をスタックで確認した。
 * 戻すのは JSX が finally に達したとき。こちらがタイムアウトしても、Illustrator 側の処理が
 * 続いている間は DONTDISPLAYALERTS のままになる。
 *
 * 本体を関数で包むのは、try ブロックの中に関数宣言を置かないため（ES3 では未定義の動作）。
 */
async function buildJsx(
  toolScript: string,
  paramsPath: string,
  resultPath: string,
): Promise<string> {
  const helpers = await getHelpers();
  return `(function() {
${helpers}
var PARAMS_PATH = ${JSON.stringify(paramsPath)};
var RESULT_PATH = ${JSON.stringify(resultPath)};
function __runTool() {
${toolScript}
}
var __prevInteractionLevel = app.userInteractionLevel;
app.userInteractionLevel = UserInteractionLevel.DONTDISPLAYALERTS;
try {
  __runTool();
} finally {
  app.userInteractionLevel = __prevInteractionLevel;
}
})();`;
}

// ─── エラーメッセージ変換 ────────────────────────────────────────────────────

/**
 * osascript の診断末尾に出る「(-1712)」形式のエラー番号だけを見る。
 * stderr には一時スクリプトのパスが必ず含まれ、その UUID に "-1712" が現れうるため、
 * 素朴な部分一致では誤分類する。
 */
export function hasOsascriptErrorCode(stderr: string, code: number): boolean {
  return new RegExp(`\\(-${code}\\)`).test(stderr);
}

function parseOsascriptError(stderr: string): string {
  if (stderr.includes('Connection is invalid')) {
    return 'Illustrator is not running. Please launch Adobe Illustrator.';
  }
  if (stderr.includes('not allowed to send keystrokes') || stderr.includes('not allowed assistive access')) {
    return 'Automation permission denied. Please allow access in System Settings > Privacy & Security > Automation.';
  }
  // -1712: Illustrator が Apple Event に応答しないまま with timeout を超えた。
  // -2741: tell ブロックのコンパイル時に用語辞書を引けなかった（Illustrator が応答しないときに出る）。
  // 実測では、ある環境でテキストフレームの生成だけが 1 回 240 秒かかり（他のツールは 0.3 秒）、
  // 既定の 30 秒・AppleScript の 120 秒を超えて両方のエラーが出た。原因は未特定で、
  // こちら側のヘルパは全てゼロ秒だったため Illustrator 側の処理と見ている。
  // 未インストールのバージョンを set_illustrator_version で指定した場合も -2741 になる。
  //
  // 番号は osascript 形式の末尾「(-1712)」の形だけを見る。stderr には必ず一時スクリプトの
  // パスが入り、その UUID の 4 桁グループが "1712" になりうるため、includes('-1712') だと
  // 無関係なエラーを誤分類する（例: run-xxxxxxxx-1712-4xxx-....scpt）。
  // 断定は避け、元の診断も必ず残す（別原因のときに調査材料を失わないため）。
  if (hasOsascriptErrorCode(stderr, 1712)) {
    return 'Illustrator did not respond before the AppleEvent timeout. '
      + 'It is often busy rather than crashed: on some systems a single text operation has been measured '
      + 'taking minutes while every other tool returned in under a second. '
      + 'Wait for it to settle, or raise ILLUSTRATOR_MCP_TIMEOUT_NORMAL / ILLUSTRATOR_MCP_TIMEOUT_HEAVY (ms), then retry. '
      + 'Check the document state before retrying so the operation is not applied twice. '
      + `Original error: ${stderr.trim()}`;
  }
  if (hasOsascriptErrorCode(stderr, 2741)) {
    return 'Could not read Illustrator\'s scripting terminology to compile the script. '
      + 'Either Illustrator is busy and not answering Apple Events, or the version set with '
      + 'set_illustrator_version is not installed at that path. Check the version, wait for Illustrator to settle, '
      + 'and check the document state before retrying so the operation is not applied twice. '
      + `Original error: ${stderr.trim()}`;
  }
  return stderr;
}

function parsePowerShellError(stderr: string): string {
  if (stderr.includes('Cannot create ActiveX component') || stderr.includes('80080005') || stderr.includes('80040154')) {
    return 'Illustrator is not running or is not installed. Please launch Adobe Illustrator.';
  }
  return stderr;
}

/**
 * execFile はタイムアウト時に code: 'ETIMEDOUT' を付けない（Node v24 実測: code=null, killed=true）。
 * killed は Node 自身の kill でのみ true だが、念のため経過時間も見る。
 */
function isExecTimeout(error: ExecFileException, timeout: number, elapsedMs: number): boolean {
  return error.killed === true && elapsedMs >= timeout * 0.9;
}

export function getExecFailureMessage(
  error: ExecFileException,
  stderr: string,
  timeout: number,
  transport: Transport,
  elapsedMs: number,
): string {
  if (isExecTimeout(error, timeout, elapsedMs)) {
    return `Script execution timed out after ${timeout}ms. `
      + 'Illustrator may still be processing the script in the background — '
      + 'check the document state before retrying so the operation is not applied twice. '
      + 'To allow more time, set the ILLUSTRATOR_MCP_TIMEOUT_NORMAL (default 30000) or '
      + 'ILLUSTRATOR_MCP_TIMEOUT_HEAVY (default 60000) environment variable in ms.';
  }
  if (error.killed) {
    return `Script execution was terminated${error.signal ? ` by signal ${error.signal}` : ''}`;
  }
  if (transport === 'powershell') return parsePowerShellError(stderr || error.message);
  return parseOsascriptError(stderr || error.message);
}

// ─── 各トランスポートの実行ロジック ─────────────────────────────────────────

async function executeViaOsascript(
  jsxCode: string,
  params: unknown,
  timeout: number,
  activate: boolean,
): Promise<JsxResult> {
  const files = createTempFiles();
  try {
    await writeParams(files.paramsPath, params);
    const fullJsx = await buildJsx(jsxCode, files.paramsPath, files.resultPath);
    await writeJsx(files.scriptPath, fullJsx);
    await writeAppleScript(files.runnerPath, files.scriptPath, { activate, appPath: getAppPath(), timeoutMs: timeout });

    const startedAt = Date.now();
    await new Promise<void>((resolve, reject) => {
      execFile('osascript', [files.runnerPath], { timeout }, (error, _stdout, stderr) => {
        if (error) {
          reject(new Error(getExecFailureMessage(error, stderr, timeout, 'osascript', Date.now() - startedAt)));
        } else {
          resolve();
        }
      });
    });

    return await readAndValidateResult(files.resultPath);
  } finally {
    await cleanupTempFiles(files);
  }
}

async function executeViaPowerShell(
  jsxCode: string,
  params: unknown,
  timeout: number,
  activate: boolean,
): Promise<JsxResult> {
  const files = createTempFiles();
  try {
    await writeParams(files.paramsPath, params);
    const fullJsx = await buildJsx(jsxCode, files.paramsPath, files.resultPath);
    await writeJsx(files.scriptPath, fullJsx);
    await writePowerShellScript(files.runnerPath, files.scriptPath, { activate, appPath: getAppPath() });

    const startedAt = Date.now();
    await new Promise<void>((resolve, reject) => {
      execFile(
        'powershell.exe',
        // ユーザープロファイル（conda 等のフック）を読まず、コンソールも出さない
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', files.runnerPath],
        { timeout, windowsHide: true },
        (error, _stdout, stderr) => {
          if (error) {
            reject(new Error(getExecFailureMessage(error, stderr, timeout, 'powershell', Date.now() - startedAt)));
          } else {
            resolve();
          }
        },
      );
    });

    return await readAndValidateResult(files.resultPath);
  } finally {
    await cleanupTempFiles(files);
  }
}

/** JSX が error: true を返したときの例外。result は追加情報ごと server.ts がツール応答に使う */
export class JsxToolError extends Error {
  constructor(message: string, readonly result: JsxResult) {
    super(message);
    this.name = 'JsxToolError';
  }
}

async function readAndValidateResult(resultPath: string): Promise<JsxResult> {
  let result: JsxResult;
  try {
    result = await readResult(resultPath) as JsxResult;
  } catch {
    throw new Error(
      'JSX terminated without producing a result file. An uncaught exception may have occurred within the JSX script.',
    );
  }
  if (result.error) {
    const parts: string[] = [];
    if (result.message) parts.push(result.message as string);
    if (result.line != null) parts.push(`(JSX line ${result.line})`);
    if (result.warnings instanceof Array && result.warnings.length > 0) {
      parts.push(`Warnings: ${result.warnings.map((warning) => String(warning)).join(' | ')}`);
    }
    throw new JsxToolError(parts.length > 0 ? parts.join(' ') : 'An unknown error occurred during JSX execution', result);
  }
  return result;
}

// ─── 公開 API ────────────────────────────────────────────────────────────────

/**
 * JSX を実行する（排他制御なし — 内部用）
 */
async function executeJsxRaw(
  jsxCode: string,
  params?: unknown,
  timeout: number = TIMEOUT_NORMAL,
  activate: boolean = false,
): Promise<JsxResult> {
  const transport = getTransport();
  switch (transport) {
    case 'osascript':
      return await executeViaOsascript(jsxCode, params, timeout, activate);
    case 'powershell':
      return await executeViaPowerShell(jsxCode, params, timeout, activate);
    default: {
      const _: never = transport;
      throw new Error(`Unknown transport: ${_ as string}`);
    }
  }
}

/**
 * JSX を実行する（排他制御付き — 公開 API）
 * pendingCount は jsxLimit の外側で管理し、キュー待ちのタスクも追跡する
 */
export async function executeJsx(
  jsxCode: string,
  params?: unknown,
  options?: { timeout?: number; activate?: boolean },
): Promise<JsxResult> {
  pendingCount++;
  try {
    return await jsxLimit(() => executeJsxRaw(
      jsxCode,
      params,
      options?.timeout ?? TIMEOUT_NORMAL,
      options?.activate ?? false,
    ));
  } finally {
    pendingCount--;
    if (pendingCount === 0 && pendingResolvers.length > 0) {
      pendingResolvers.splice(0).forEach((r) => r());
    }
  }
}

/**
 * 重い処理用の JSX 実行（タイムアウト延長）。
 * activate: true を指定するのは次の 2 種類だけ。
 * 1. executeMenuCommand を使うツール（前面でないと失敗する）
 * 2. テキストを作るツール（警告ダイアログが有効だと、背面では 1 API あたり 240 秒待たされた。
 *    buildJsx が DONTDISPLAYALERTS にするようになり、背面でも約 0.3 秒で終わることを
 *    pointText / areaText / contents で確認したが、パス上文字などは未確認なので前面化は残している）
 */
export async function executeJsxHeavy(
  jsxCode: string,
  params?: unknown,
  options?: { activate?: boolean },
): Promise<JsxResult> {
  return executeJsx(jsxCode, params, {
    timeout: TIMEOUT_HEAVY,
    activate: options?.activate ?? false,
  });
}

// ─── デバッグ用エクスポート ──────────────────────────────────────────────────
export { getTransport as TRANSPORT };
