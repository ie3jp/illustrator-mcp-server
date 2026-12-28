import { describe, it, expect, vi, beforeEach } from 'vitest';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const captured = vi.hoisted(() => ({ code: '', params: {} as Record<string, unknown> }));
vi.mock('../../src/executor/jsx-runner.js', () => {
  const run = async (code: string, params: Record<string, unknown>) => {
    captured.code = code;
    captured.params = params;
    return { success: true };
  };
  return { executeJsx: run, executeJsxHeavy: run };
});
import { z } from 'zod';
import { register as registerPathfinder } from '../../src/tools/modify/pathfinder.js';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const common = readFileSync(new URL('../../src/jsx/helpers/common.jsx', import.meta.url), 'utf8');
const noteHelpers = common.slice(common.indexOf('function _findNoteMetaTag'), common.indexOf('// note へ書き込み'));
const nsLine = common.match(/^var NOTE_META_NAMESPACE.*$/m)![0];
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

async function run(register: (s: Any) => void, args: Any, items: Record<string, Any>, app: Any) {
  let schema: Any; let handler: Any;
  register({ registerTool: (_n: string, c: Any, h: Any) => { schema = z.object(c.inputSchema); handler = h; } });
  await handler(schema.parse(args));
  let result: Any;
  const ctx = {
    app, PARAMS_PATH: '', RESULT_PATH: '',
    preflightChecks: () => null, readParamsFile: () => captured.params,
    writeResultFile: (_p: string, r: Any) => { result = r; },
    findItemByUUID: (u: string) => items[u] ?? null,
    isItemEffectivelyLocked: (i: Any) => i.locked === true,
    ensureUUID: (i: Any) => (i.uuid ??= 'new-uuid'), verifyItemDefault: () => ({}),
    extractUUIDFromNote: (n: string) => (/^[0-9a-f-]{36}/.test(n) ? n.slice(0, 36) : null),
    executeMenuCommandSafe: (c: string) => app.executeMenuCommand(c),
    ElementPlacement: { PLACEATBEGINNING: 'begin', PLACEBEFORE: 'before', PLACEATEND: 'end' },
  };
  vm.runInNewContext(`${nsLine}\n${noteHelpers}\n${captured.code}`, ctx);
  return result;
}

describe('pathfinder', () => {
  function dom(outcome: 'ok' | 'unchanged' | 'raster' | 'throw' = 'ok') {
    const parent: Any = { typename: 'Layer', visible: true, pageItems: [] };
    const detach = (n: Any) => { const p = n.parent.pageItems; p.splice(p.indexOf(n), 1); };
    const node = (typename: string, props: Any = {}): Any => {
      const n: Any = { typename, note: '', name: '', parent, ...props };
      n.remove = vi.fn(() => detach(n));
      n.move = (ref: Any) => { detach(n); const p = ref.parent.pageItems; p.splice(p.indexOf(ref), 0, n); n.parent = ref.parent; };
      n.duplicate = (g: Any) => { const c = node(typename, { ...props, note: n.note, parent: g }); g.pageItems.unshift(c); return c; };
      return n;
    };
    parent.groupItems = { add: () => { const g = node('GroupItem', { pageItems: [] }); parent.pageItems.unshift(g); return g; } };
    const commands: string[] = [];
    let order: string[] = [];
    const doc: Any = { selection: null };
    const app: Any = { activeDocument: doc, executeMenuCommand: (c: string) => {
      commands.push(c);
      const g = parent.pageItems.find((n: Any) => n.typename === 'GroupItem' && n.selected);
      if (c !== 'expandStyle') { order = g.pageItems.map((n: Any) => n.tag); return; }
      if (outcome === 'throw') throw new Error('boom');
      if (outcome !== 'unchanged') g.pageItems = [node(outcome === 'raster' ? 'RasterItem' : 'PathItem', { parent: g })];
      doc.selection = [g];
    } };
    const a = node('PathItem', { note: A, tag: 'a', geometricBounds: [0, 100, 100, 0] });
    const b = node('PathItem', { note: B, tag: 'b', geometricBounds: [50, 80, 150, 20] });
    parent.pageItems.push(b, a);
    return { parent, app, a, b, commands, order: () => order };
  }
  const go = (d: Any, args: Any = {}) => run(registerPathfinder, { operation: 'subtract', uuids: [A, B], ...args }, { [A]: d.a, [B]: d.b }, d.app);

  it('先頭を最背面にして型抜きし、結果だけを残す', async () => {
    const d = dom();
    const r = await go(d, { name: 'cut' });
    expect(r).toMatchObject({ success: true, originals: 'removed', uuid: 'new-uuid' });
    expect(d.commands).toEqual(['Live Pathfinder Subtract', 'expandStyle']);
    expect(d.order()).toEqual(['b', 'a']);
    expect(d.parent.pageItems.map((n: Any) => n.name)).toEqual(['cut']);
  });

  it('keep_originals では元を残す', async () => {
    const d = dom();
    expect((await go(d, { keep_originals: true })).originals).toBe('kept');
    expect(d.parent.pageItems.slice(1)).toEqual([d.b, d.a]);
  });

  it.each(['unchanged', 'raster', 'throw'] as const)('%s なら元のオブジェクトに触らず作業用グループを消す', async (outcome) => {
    const d = dom(outcome);
    expect((await go(d)).error).toBe(true);
    expect(d.parent.pageItems).toEqual([d.b, d.a]);
    expect(d.a.note).toBe(A);
  });

  it('重ならない・ロック・非対応の種類は計算前に断る', async () => {
    const far = dom(); far.b.geometricBounds = [500, 80, 600, 20];
    expect((await go(far)).message).toContain('nothing to cut');
    expect((await go(far, { operation: 'intersect' })).message).toContain('do not overlap');
    const locked = dom(); locked.b.locked = true;
    expect((await go(locked)).blocked).toEqual([B]);
    const image = dom(); image.b.typename = 'PlacedItem';
    expect((await go(image)).unsupported).toHaveLength(1);
    for (const d of [far, locked, image]) expect(d.commands).toEqual([]);
  });
});
