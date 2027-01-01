import { describe, it, expect, vi, beforeEach } from 'vitest';
import vm from 'node:vm';

const cap = vi.hoisted(() => ({ code: '', params: {} as Record<string, unknown>, options: {} as Record<string, unknown> }));
vi.mock('../../src/executor/jsx-runner.js', () => ({
  TIMEOUT_HEAVY: 60_000,
  executeJsx: async (code: string, params: any, options: any) => { Object.assign(cap, { code, params, options }); return {}; },
}));
import { z } from 'zod';
import { register } from '../../src/tools/modify/replace-artboard.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
let app: any; let files: Map<string, any>; let saveFails: boolean;

const frozen = (l: any): boolean => !!l && l.typename === 'Layer' && (l.locked || !l.visible || frozen(l.parent));
const item = (name: string, b: number[], props: any = {}): any => {
  const it: any = { typename: 'PathItem', name, locked: false, hidden: false, position: [b[0], b[1]], ...props };
  Object.defineProperty(it, 'visibleBounds', { get: () => [it.position[0], it.position[1], it.position[0] + b[2] - b[0], it.position[1] + b[3] - b[1]] });
  it.duplicate = (l: any) => { if (frozen(l)) throw new Error('layer frozen'); const c = item(name, b, { position: [...it.position], locked: it.locked, hidden: it.hidden }); c.parent = l; l.pageItems.push(c); return c; };
  it.translate = (x: number, y: number) => { if (it.locked) throw new Error('locked'); it.position = [it.position[0] + x, it.position[1] + y]; };
  it.remove = () => { if (it.locked || frozen(it.parent)) throw new Error('locked'); it.parent.pageItems.splice(it.parent.pageItems.indexOf(it), 1); };
  return it;
};
const adopt = (parent: any, layers: any[]) => {
  layers.forEach((l) => { l.parent = parent; });
  (layers as any).add = () => { const n = layer('', []); n.parent = parent; layers.unshift(n); return n; };
  return layers;
};
const layer = (name: string, pageItems: any[], props: any = {}): any => {
  const l: any = { typename: 'Layer', name, pageItems, visible: true, locked: false, ...props };
  l.layers = adopt(l, props.layers ?? []);
  pageItems.forEach((i) => { i.parent = l; });
  l.remove = () => { l.parent.layers.splice(l.parent.layers.indexOf(l), 1); };
  l.move = (rel: any, where: string) => {
    const list = l.parent.layers;
    list.splice(list.indexOf(l), 1);
    list.splice(list.indexOf(rel) + (where === 'after' ? 1 : 0), 0, l);
  };
  return l;
};
const doc = (path: string, layers: any[], boards: [string, number[]][], props: any = {}): any => {
  const d: any = {
    name: path.split('/').pop(), saved: true, documentColorSpace: 'rgb', fullName: { fsName: path, exists: true },
    artboards: boards.map(([name, artboardRect]) => ({ name, artboardRect })), ...props,
    saveAs: vi.fn((f: any) => { if (saveFails) throw new Error('disk full'); files.set(f.fsName, d); d.fullName = f; d.name = f.name; }),
    close: vi.fn(() => { app.documents.splice(app.documents.indexOf(d), 1); }),
  };
  d.layers = adopt(d, layers);
  files.set(path, d);
  return d;
};

async function run(replacements: any[], args: any = {}) {
  let schema: any; let handler: any;
  register({ registerTool: (_n: string, c: any, h: any) => { schema = z.object(c.inputSchema); handler = h; } } as any);
  await handler(schema.parse({ replacements, ...args }));
  let result: any;
  class File {
    fsName: string; constructor(p: string) { this.fsName = p; }
    get exists() { return files.has(this.fsName); } get name() { return this.fsName.split('/').pop(); }
    get parent() { return { exists: !this.fsName.startsWith('/none'), fsName: '/none' }; }
  }
  vm.runInNewContext(cap.code, {
    app, File, PARAMS_PATH: '', RESULT_PATH: '', preflightChecks: () => null,
    readParamsFile: () => cap.params, writeResultFile: (_p: string, r: any) => { result = r; },
    IllustratorSaveOptions: class {}, SaveOptions: { DONOTSAVECHANGES: 'no' },
    ElementPlacement: { PLACEATEND: 'end', PLACEAFTER: 'after', PLACEBEFORE: 'before' },
  });
  return result;
}
const tree = (d: any) => d.layers.map((l: any) => `${l.name}: ${l.pageItems.map((i: any) => i.name).join(',')}`);

describe('replace_artboard', () => {
  let master: any;
  const edited = (layers: any[], name = 'Two', rect = [0, 100, 100, 0], props = {}) => doc('/d/two.ai', layers, [[name, rect]], props);
  beforeEach(() => {
    files = new Map(); saveFails = false;
    master = doc('/d/master.ai', [
      layer('Text', [item('t1', [10, 90, 20, 80]), item('t2', [210, 90, 220, 80])], { locked: true }),
      layer('Art two', [item('a2', [205, 95, 295, 5], { locked: true })], { visible: false }),
      layer('Art one', [item('a1', [5, 95, 95, 5])]),
    ], [['One', [0, 100, 100, 0]], ['Two', [200, 100, 300, 0]]]);
    app = { documents: [master], activeDocument: master, open: vi.fn((f: any) => { const d = files.get(f.fsName); app.documents.push(d); app.activeDocument = d; return d; }) };
  });

  it('名前で対応するアートボードだけを置き換え、新しいファイルに保存する', async () => {
    const e = edited([layer('Text', [item('new text', [30, 90, 40, 80])]), layer('Art two', [item('new art', [5, 95, 95, 5], { locked: true })])]);
    const r = await run([{ source_path: '/d/two.ai' }]);
    expect(r).toMatchObject({ success: true, path: '/d/master_2.ai', original: '/d/master.ai', replaced: [{ index: 1, removed: 2, added: 2 }] });
    expect(tree(master)).toEqual(['Text: t1,new text', 'Art two: new art', 'Art one: a1']);
    expect(master.layers[1].pageItems[0].position).toEqual([205, 95]);
    // 共有レイヤーの状態は元のまま、専用レイヤーは編集後の状態
    expect([master.layers[0].locked, master.layers[1].visible]).toEqual([true, true]);
    expect(e.close).toHaveBeenCalled();
    expect(app.activeDocument).toBe(master);
    expect(cap.options.timeout).toBe(600_000);
  });

  it('増えたレイヤーは重ね順どおりに入り、無くなったレイヤーは消える', async () => {
    edited([layer('Text', [item('t', [30, 90, 40, 80])]), layer('Extra', [item('x', [1, 9, 5, 5])]), layer('Extra 2', [item('y', [1, 9, 5, 5])])]);
    expect((await run([{ source_path: '/d/two.ai' }])).success).toBe(true);
    expect(tree(master)).toEqual(['Text: t1,t', 'Extra: x', 'Extra 2: y', 'Art one: a1']);
  });

  it('どちらも 1 レイヤーなら名前が違っても元の名前を残す', async () => {
    doc('/d/one.ai', [layer('Layer 1', [item('n', [1, 9, 5, 5])])], [['Whatever', [0, 100, 100, 0]]]);
    master.layers[0].pageItems.splice(0, 1);
    const r = await run([{ source_path: '/d/one.ai', artboard_index: 0 }]);
    expect(tree(master)).toEqual(['Text: t2', 'Art two: a2', 'Art one: n']);
    expect(r.warnings[0]).toContain('Whatever');
  });

  it.each([
    ['隣にはみ出す', () => edited([layer('L', [item('wide', [-150, 90, 50, 10])])]), {}, 'wide'],
    ['大きさが違う', () => edited([layer('L', [item('x', [1, 9, 5, 5])])], 'Two', [0, 200, 100, 0]), {}, 'size'],
    ['名前が無い', () => edited([layer('L', [item('x', [1, 9, 5, 5])])], 'Three'), {}, 'artboard_index'],
    ['空', () => edited([layer('L', [])]), {}, 'empty'],
    ['カラーモード', () => edited([layer('L', [item('x', [1, 9, 5, 5])])], 'Two', undefined, { documentColorSpace: 'cmyk' }), {}, 'color mode'],
    ['既存ファイル', () => edited([layer('L', [item('x', [1, 9, 5, 5])])]), { output_path: '/d/master.ai' }, 'already exists'],
    ['未保存', () => { edited([layer('L', [item('x', [1, 9, 5, 5])])]); master.saved = false; }, {}, 'unsaved'],
    ['元が隣にまたがる', () => { edited([layer('L', [item('x', [1, 9, 5, 5])])]); const i = item('both', [50, 90, 250, 80]); i.parent = master.layers[2]; master.layers[2].pageItems.push(i); }, {}, 'both'],
  ])('%s: 何も変えずに断る', async (_n, prepare, args, message) => {
    prepare();
    const before = tree(master);
    const r = await run([{ source_path: '/d/two.ai' }], args);
    expect(r.error).toBe(true);
    expect(r.message).toContain(message);
    expect(r.message).toContain('Nothing was changed');
    expect(tree(master)).toEqual(before);
    expect(app.documents).toEqual([master]);
    expect(master.saveAs).not.toHaveBeenCalled();
  });

  it('同じアートボードを 2 度指定したら断る', async () => {
    edited([layer('L', [item('x', [1, 9, 5, 5])])]);
    expect((await run([{ source_path: '/d/two.ai' }, { source_path: '/d/two.ai', artboard_index: 1 }])).message).toContain('twice');
  });

  it('途中で失敗したら保存せずに閉じ、元のファイルを開き直す', async () => {
    saveFails = true;
    edited([layer('L', [item('x', [1, 9, 5, 5])])]);
    const r = await run([{ source_path: '/d/two.ai' }]);
    expect(r.message).toContain('disk full');
    expect(master.close).toHaveBeenCalledWith('no');
    expect(app.open.mock.calls.at(-1)[0].fsName).toBe('/d/master.ai');
  });
});
