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
import { register as registerFit } from '../../src/tools/utility/check-text-fit.js';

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

describe('check_text_fit', () => {
  const RECT = [0, 0, 400, -300];
  const L: Any = { typename: 'Layer', name: 'L' };
  const text = (contents: string, visible: string[], b: number[], props: Any = {}): Any => ({
    typename: 'TextFrame', contents, lines: visible.map((c) => ({ contents: c })), geometricBounds: b, note: '', parent: L,
    duplicate: () => ({ geometricBounds: b, createOutline: () => ({ geometricBounds: b, remove() {} }) }), ...props,
  });
  const box = (b: number[], props: Any = {}): Any => ({ typename: 'PathItem', filled: true, clipping: false, guides: false, geometricBounds: b, name: 'panel', parent: L, ...props });
  async function go(pageItems: Any[], args: Any = {}) {
    await prepare(registerFit, args);
    const closed = vi.fn();
    const doc = { pageItems, artboards: [{}], documentColorSpace: 'rgb' };
    const app = { activeDocument: doc, documents: { add: () => ({ layers: [{}], close: closed }) } };
    const out: Any = {};
    vm.runInNewContext(captured.code, {
      ...context(app, {}, out),
      getArtboardIndexForItem: (t: Any) => { const b = t.geometricBounds; const x = (b[0] + b[2]) / 2; return x >= 0 && x <= 400 ? 0 : -1; },
      getArtboardRectByIndex: () => RECT, getParentLayerName: () => 'L',
      newTextReadLog: () => ({ count: 0 }), noteTextReadFailure: (_l: Any, _t: Any, _w: string, e: Error) => { throw e; },
      markTextReadFailures: (r: Any) => r,
    });
    return { r: out.result, closed };
  }
  const IN = [50, -50, 150, -80];

  it('隠れた文字数を数え、改行や末尾の空行はあふれにしない', async () => {
    const { r } = await go([text('a b\rcd ef', ['a b'], IN), text('ab\r\r\r', ['ab'], IN), text('ab cd\u0003ef', ['ab ', 'cd', 'ef'], IN)]);
    expect(r.issues.map((i: Any) => i.problems)).toEqual([[{ type: 'text_cut_off', hiddenCharacters: 4 }]]);
    expect(r.checkedCount).toBe(3);
  });

  it('アートボードからのはみ出し。中心が外に出ていても、余白指定でも見つける', async () => {
    const far = text('far', ['far'], [390, -50, 520, -80]);
    const near = text('near', ['near'], [300, -50, 390, -80]);
    expect((await go([far, near])).r.issues.map((i: Any) => i.problems[0])).toEqual([{ type: 'outside_artboard', overBy: { right: 120 } }]);
    expect((await go([near], { margin: 20 })).r.issues[0].problems[0]).toEqual({ type: 'near_artboard_edge', overBy: { right: 10 } });
  });

  it('すぐ後ろの図形とだけ比べる。手前の図形・細い線・塗りなしは無視', async () => {
    const t = text('wide', ['wide'], IN);
    const { r, closed } = await go([box([90, -40, 110, -90]), t, box([50, -64, 150, -66]), box([60, -40, 120, -90], { filled: false }), box([40, -40, 130, -90]), box([0, 0, 400, -300])]);
    expect(r.issues[0].problems).toEqual([{ type: 'outside_shape', overBy: { right: 20 }, shapeUuid: 'new-uuid', shapeName: 'panel' }]);
    expect(closed).toHaveBeenCalled();
    expect((await go([t, box([40, -40, 130, -90])], { check_shapes: false })).r.issueCount).toBe(0);
  });

  it('クリッピングマスクで切れた文字を見つけ、非表示は飛ばす', async () => {
    const g: Any = { typename: 'GroupItem', clipped: true, parent: L };
    const t = text('clip', ['clip'], IN, { parent: g });
    g.pageItems = [box([40, -40, 100, -90], { clipping: true }), t];
    expect((await go([t, text('x', [], IN, { hidden: true })])).r.issues[0].problems).toEqual([{ type: 'cut_by_clipping_mask', overBy: { right: 50 } }]);
  });
});
