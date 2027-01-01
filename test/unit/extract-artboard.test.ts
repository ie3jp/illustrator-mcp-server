import { describe, it, expect, vi, beforeEach } from 'vitest';
import vm from 'node:vm';

const cap = vi.hoisted(() => ({ code: '', params: {} as Record<string, unknown> }));
vi.mock('../../src/executor/jsx-runner.js', () => ({
  executeJsxHeavy: async (code: string, params: Record<string, unknown>) => { cap.code = code; cap.params = params; return {}; },
}));
import { z } from 'zod';
import { register } from '../../src/tools/modify/extract-artboard.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
let app: any; let files: Set<string>; let saveFails: boolean; let landed: number[];

const item = (name: string, b: number[], props: any = {}): any => ({
  typename: 'PathItem', name, visibleBounds: b, geometricBounds: b, position: [b[0], b[1]], locked: false, hidden: false, ...props,
  duplicate(this: any, layer: any) {
    const c = { ...this, parent: layer, position: [b[0] + landed[0], b[1] + landed[1]] };
    c.translate = (x: number, y: number) => { if (c.locked) throw new Error('locked'); c.position = [c.position[0] + x, c.position[1] + y]; };
    layer.pageItems.push(c);
    return c;
  },
});
const layer = (name: string, pageItems: any[], props: any = {}): any => {
  const l: any = { typename: 'Layer', name, pageItems, layers: [], visible: true, locked: false, ...props };
  l.layers.add = () => { const n = layer('', []); l.layers.unshift(n); return n; };
  return l;
};
const doc = (name: string, layers: any[], rects: number[][]): any => {
  const d: any = {
    name, layers, fullName: { fsName: `/d/${name}`, exists: true, parent: { fsName: '/d' } }, documentColorSpace: 'rgb',
    artboards: rects.map((artboardRect, i) => ({ artboardRect, name: `Board ${i}: a` })),
    get pageItems() { const all = (ls: any[]): any[] => ls.flatMap((l) => [...l.pageItems, ...all(l.layers)]); return all(layers); },
    saveAs: vi.fn((f: any) => { if (saveFails) throw new Error('disk full'); files.add(f.fsName); }),
    close: vi.fn(() => { app.documents.splice(app.documents.indexOf(d), 1); }),
  };
  layers.forEach((l) => { l.remove = () => layers.splice(layers.indexOf(l), 1); });
  (layers as any).add = () => { const n = layer('', []); layers.unshift(n); return n; };
  return d;
};

async function run(args: any = {}) {
  let schema: any; let handler: any;
  register({ registerTool: (_n: string, c: any, h: any) => { schema = z.object(c.inputSchema); handler = h; } } as any);
  await handler(schema.parse({ artboard_index: 1, ...args }));
  let result: any;
  class File { fsName: string; constructor(p: string) { this.fsName = p; } get exists() { return files.has(this.fsName); } get parent() { return { exists: !this.fsName.startsWith('/none'), fsName: '/none' }; } }
  vm.runInNewContext(cap.code, {
    app, File, Folder: { fs: 'Macintosh', desktop: { fsName: '/desk' } }, PARAMS_PATH: '', RESULT_PATH: '',
    preflightChecks: () => null, readParamsFile: () => cap.params, writeResultFile: (_p: string, r: any) => { result = r; },
    DocumentPreset: class {}, IllustratorSaveOptions: class {}, DocumentColorSpace: { CMYK: 'cmyk' },
    ElementPlacement: { PLACEATEND: 'end' }, SaveOptions: { DONOTSAVECHANGES: 'no' },
  });
  return result;
}

describe('extract_artboard', () => {
  let src: any; let made: any;
  beforeEach(() => {
    files = new Set(); saveFails = false; landed = [0, 0]; made = null;
    const clip = item('mask', [210, 90, 250, 50], { clipping: true });
    const neighbourClip = item('mask', [10, 90, 50, 50], { clipping: true });
    src = doc('master.ai', [
      layer('Top', [item('front', [220, 90, 240, 70]), item('back', [205, 95, 300, 10])], { locked: true }),
      layer('Other', [item('left only', [0, 100, 100, 0]), item('touching', [50, 100, 200.3, 0])]),
      layer('Clips', [
        item('here', [0, 100, 260, 0], { typename: 'GroupItem', clipped: true, pageItems: [clip] }),
        item('hidden overflow', [0, 100, 260, 0], { typename: 'GroupItem', clipped: true, pageItems: [neighbourClip] }),
      ]),
    ], [[0, 100, 100, 0], [200, 100, 300, 0]]);
    app = { documents: [src], activeDocument: src };
    app.documents.addDocument = () => { made = doc('new', [layer('Layer 1', [])], [[0, 100, 100, 0]]); app.documents.push(made); return made; };
  });
  const names = () => made.layers.map((l: any) => [l.name, l.pageItems.map((i: any) => i.name)]);

  it('そのアートボードに見えるものだけを、レイヤーと重ね順を保って複製する', async () => {
    const r = await run({ output_path: '/d/one' });
    expect(r).toMatchObject({ success: true, path: '/d/one.ai', objectCount: 3, layerCount: 2, activeDocument: 'master.ai' });
    expect(names()).toEqual([['Top', ['front', 'back']], ['Clips', ['here']]]);
    expect(made.layers[0].locked).toBe(true);
    expect(made.close).toHaveBeenCalled();
    expect(app.activeDocument).toBe(src);
    expect(src.saveAs).not.toHaveBeenCalled();
  });

  it('座標がずれて入ったら直す（ロック状態は保つ）', async () => {
    landed = [30, -7];
    src.layers[0].pageItems[0].locked = true;
    await run();
    expect(made.layers[0].pageItems.map((i: any) => i.position)).toEqual([[220, 90], [205, 95]]);
    expect(made.layers[0].pageItems[0].locked).toBe(true);
  });

  it('保存先を省略するとアートボード名で、既存ファイルは避ける', async () => {
    files.add('/d/Board 1- a.ai');
    expect((await run()).path).toBe('/d/Board 1- a_2.ai');
  });

  it.each([
    [{ artboard_index: 9 }, 'does not exist'], [{ output_path: '/none/x.ai' }, 'directory'],
    [{ output_path: '/d/master.ai', overwrite: true }, 'is open'], [{ output_path: '/d/old.ai' }, 'already exists'],
  ])('%j は何も作らずエラー', async (args, message) => {
    files.add('/d/old.ai');
    expect((await run(args)).message).toContain(message);
    expect(made).toBeNull();
  });

  it('保存に失敗したら作りかけの文書を閉じて元に戻る', async () => {
    saveFails = true;
    expect((await run()).message).toContain('disk full');
    expect(app.documents).toHaveLength(1);
    expect(app.activeDocument).toBe(src);
  });

  it('open_result では新しい文書を開いたままにする', async () => {
    await run({ open_result: true });
    expect(made.close).not.toHaveBeenCalled();
  });
});
