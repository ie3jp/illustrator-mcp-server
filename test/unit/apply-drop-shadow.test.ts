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
import { register as registerShadow } from '../../src/tools/modify/apply-drop-shadow.js';
import { fakeTags, rejectTagWrites, tagValue } from './helpers/fake-illustrator.js';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const common = readFileSync(new URL('../../src/jsx/helpers/common.jsx', import.meta.url), 'utf8');
const tagHelpers = common.slice(common.indexOf('var UUID_TAG_NAME'), common.indexOf('// 1.14.0 以前が XML の note'));
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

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
    ElementPlacement: { PLACEATBEGINNING: 'begin', PLACEBEFORE: 'before', PLACEATEND: 'end' },
    BlendModes: { NORMAL: 'normal' },
    DocumentColorSpace: { CMYK: 'cmyk', RGB: 'rgb' },
  };
  vm.runInNewContext(`${tagHelpers}\n${captured.code}`, ctx);
  return result;
}

describe('apply_drop_shadow', () => {
  let layer: Any; let item: Any; let app: Any; let effects: string[];
  const detach = (n: Any) => { const p = n.parent.pageItems; p.splice(p.indexOf(n), 1); };
  const node = (typename: string, parent: Any, props: Any = {}): Any => {
    const n: Any = { typename, parent, note: '', tags: fakeTags(), blendingMode: 'normal', pageItems: [], ...props };
    n.remove = () => detach(n);
    n.move = (ref: Any, how: string) => {
      detach(n);
      if (how === 'end') { ref.pageItems.push(n); n.parent = ref; } else { const p = ref.parent.pageItems; p.splice(p.indexOf(ref), 0, n); n.parent = ref.parent; }
    };
    n.groupItems = { add: () => { const g = node('GroupItem', n); n.pageItems.unshift(g); return g; } };
    n.applyEffect = (x: string) => { if (props.fail || app.fail) throw new Error('boom'); effects.push(x); };
    return n;
  };
  beforeEach(() => {
    effects = [];
    app = { activeDocument: { documentColorSpace: 'rgb' } };
    layer = node('Layer', null, { visible: true });
    item = node('PathItem', layer, { note: A, tag: 'item' });
    layer.pageItems.push(node('PathItem', layer, { tag: 'front' }), item, node('PathItem', layer, { tag: 'back' }));
  });
  const go = (args: Any = {}) => run(registerShadow, { uuids: [A], ...args }, { [A]: item }, app);
  const tags = () => layer.pageItems.map((n: Any) => n.tag ?? n.name);

  it.each([
    ['rgb', { type: 'rgb', r: 255, g: 0, b: 51 }, '5 1 0 0.2'],
    ['rgb', { type: 'cmyk', c: 0, m: 20, y: 90, k: 0 }, '1 0 0.2 0.9 0'],
    ['rgb', { type: 'gray', value: 0 }, '5 1 1 1'],
    ['cmyk', { type: 'gray', value: 25 }, '1 0 0 0 0.25'],
  ])('%s 文書の色 %j は種別 1 か 5 で書き出す（種別 4 は Illustrator が落ちる）', async (space, color, fill) => {
    app.activeDocument.documentColorSpace = space;
    expect((await go({ color })).success).toBe(true);
    expect(effects[0]).toContain(`<Fill color="${fill}"/>`);
    expect(effects[0]).toContain('I csrc 0');
  });

  it('色なしは暗い影。極小値も指数表記にならない', async () => {
    await go({ offset_x: 1e-7, blur: 0 });
    expect(effects[0]).toContain('R horz 0 ');
    expect(effects[0]).toContain('I csrc 1');
    expect(effects[0]).not.toContain('sclr');
  });

  it('同じ重ね順の専用グループに入れ、2 回目は入れ替える', async () => {
    const first = await go();
    expect(tags()).toEqual(['front', 'Drop Shadow', 'back']);
    expect(first.shadowGroups[0].uuid).toBeTruthy();
    expect((await go({ blur: 9 })).replacedCount).toBe(1);
    expect(tags()).toEqual(['front', 'Drop Shadow', 'back']);
    expect(layer.pageItems[1].pageItems).toEqual([item]);
    expect(item.note).toBe(A);
    // 目印は note ではなくタグに書く
    expect(tagValue(item.parent, 'aiMcpShadow')).toBe('1');
    expect(item.parent.note).toBe('');
  });

  it('削除で元の階層と描画モードに戻る。影がなければ触らない', async () => {
    item.blendingMode = 'multiply';
    await go();
    expect(item.blendingMode).toBe('normal');
    expect(item.parent.blendingMode).toBe('multiply');
    expect((await go({ action: 'remove' })).success).toBe(true);
    expect(tags()).toEqual(['front', 'item', 'back']);
    expect(item.blendingMode).toBe('multiply');
    expect((await go({ action: 'remove' })).failed).toHaveLength(1);
  });

  it('途中で失敗したら元の位置へ戻す', async () => {
    app.fail = true;
    expect((await go()).failed[0].message).toBe('boom');
    expect(tags()).toEqual(['front', 'item', 'back']);

    app.fail = false;
    const add = layer.groupItems.add;
    layer.groupItems.add = () => rejectTagWrites(add());
    expect((await go()).failed[0].message).toContain('could not mark');
    expect(tags()).toEqual(['front', 'item', 'back']);
  });

  it('ロックと、中身が増えた影グループは変更前に断る', async () => {
    await go();
    item.parent.pageItems.push(node('PathItem', item.parent));
    expect((await go()).failed[0].message).toContain('holds 2 objects');
    item.locked = true;
    expect((await go()).failed[0].message).toContain('locked');
    expect(effects).toHaveLength(1);
  });
});
