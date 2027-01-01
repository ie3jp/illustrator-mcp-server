import { describe, it, expect, vi, beforeEach } from 'vitest';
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
import { register as registerEffect, WARP_STYLES } from '../../src/tools/modify/apply-effect.js';
import { register as registerFade } from '../../src/tools/modify/fade-object.js';
import { fakeTags, rejectTagWrites, tagValue } from './helpers/fake-illustrator.js';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const common = readFileSync(new URL('../../src/jsx/helpers/common.jsx', import.meta.url), 'utf8');
const tagHelpers = common.slice(common.indexOf('var UUID_TAG_NAME'), common.indexOf('// 1.14.0 以前が XML の note'));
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
    ElementPlacement: { PLACEBEFORE: 'before', PLACEATEND: 'end' },
    BlendModes: { NORMAL: 'normal' }, DocumentColorSpace: { CMYK: 'cmyk', RGB: 'rgb' },
    SaveOptions: { DONOTSAVECHANGES: 'no' },
  };
}
async function run(register: (s: Any) => void, args: Any, items: Record<string, Any>, app: Any) {
  await prepare(register, args);
  const out: Any = {};
  vm.runInNewContext(`${tagHelpers}\n${captured.code}`, context(app, items, out));
  return out.result;
}

const detach = (n: Any) => { const p = n.parent.pageItems; p.splice(p.indexOf(n), 1); };
let effects: string[];
let failEffect = false;
const node = (typename: string, parent: Any, props: Any = {}): Any => {
  const n: Any = { typename, parent, note: '', tags: fakeTags(), blendingMode: 'normal', pageItems: [], ...props };
  n.remove = () => detach(n);
  n.move = (ref: Any, how: string) => {
    detach(n);
    if (how === 'end') { ref.pageItems.push(n); n.parent = ref; } else { const p = ref.parent.pageItems; p.splice(p.indexOf(ref), 0, n); n.parent = ref.parent; }
  };
  n.groupItems = { add: () => { const g = node('GroupItem', n); n.pageItems.unshift(g); return g; } };
  n.applyEffect = (x: string) => { if (failEffect) throw new Error('boom'); effects.push(x); };
  return n;
};

describe('apply_effect', () => {
  let layer: Any; let item: Any; let app: Any;
  const go = (args: Any) => run(registerEffect, { uuids: [A], ...args }, { [A]: item }, app);
  const tags = () => layer.pageItems.map((n: Any) => n.tag ?? n.name);
  beforeEach(() => {
    effects = []; failEffect = false;
    app = { activeDocument: { documentColorSpace: 'rgb' } };
    layer = node('Layer', null);
    item = node('PathItem', layer, { note: A, tag: 'item' });
    layer.pageItems.push(node('PathItem', layer, { tag: 'front' }), item, node('PathItem', layer, { tag: 'back' }));
  });

  it('光彩の色のキーは外側 sclr・内側 gclr、色の種別は 1 か 5 だけ', async () => {
    await go({ effect: 'outer_glow', color: { type: 'rgb', r: 255, g: 0, b: 51 } });
    await go({ effect: 'inner_glow', color: { type: 'cmyk', c: 0, m: 20, y: 90, k: 0 } });
    await go({ effect: 'outer_glow' });
    expect(effects[0]).toContain('name="sclr" valueType="F"><Fill color="5 1 0 0.2"/>');
    expect(effects[1]).toContain('name="gclr" valueType="F"><Fill color="1 0 0.2 0.9 0"/>');
    expect(effects[2]).toContain('<Fill color="5 1 1 1"/>');
  });

  it('ワープ番号は 1〜15 だけを渡す（範囲外は Illustrator が落ちるおそれ）', async () => {
    for (const s of WARP_STYLES) await go({ effect: 'warp', warp_style: s });
    expect(effects.map((x) => Number(/DeformStyle (\d+)/.exec(x)![1]))).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    await expect(go({ effect: 'warp', warp_style: 'none' })).rejects.toThrow();
  });

  it('同じ効果は入れ替え、違う効果はいちばん外側に重ね、個別に外せる', async () => {
    item.blendingMode = 'multiply';
    await go({ effect: 'feather' });
    await go({ effect: 'warp' });
    expect((await go({ effect: 'feather', radius: 20 })).replacedCount).toBe(1);
    expect(tags()).toEqual(['front', 'Warp', 'back']);
    expect(layer.pageItems[1].blendingMode).toBe('multiply');
    expect(layer.pageItems[1].pageItems.map((n: Any) => n.name)).toEqual(['Feather']);
    await go({ effect: 'warp', action: 'remove' });
    await go({ effect: 'feather', action: 'remove' });
    expect(tags()).toEqual(['front', 'item', 'back']);
    expect(item.blendingMode).toBe('multiply');
    expect((await go({ effect: 'feather', action: 'remove' })).failed).toHaveLength(1);
  });

  it('影の専用グループ（aiMcpShadow=1）の外側に付ける', async () => {
    const shadow = layer.groupItems.add();
    shadow.move(item, 'before');
    shadow.tags = fakeTags([{ name: 'aiMcpShadow', value: '1' }]);
    item.move(shadow, 'end');
    await go({ effect: 'blur' });
    expect(item.parent).toBe(shadow);
    expect(shadow.parent.name).toBe('Blur');
  });

  it('目印は note ではなくタグに書き、書けなければ元のままにする', async () => {
    await go({ effect: 'blur' });
    expect(tagValue(item.parent, 'aiMcpFx')).toBe('blur');
    expect(item.parent.note).toBe('');
    await go({ effect: 'blur', action: 'remove' });

    const add = layer.groupItems.add;
    layer.groupItems.add = () => rejectTagWrites(add());
    expect((await go({ effect: 'blur' })).failed[0].message).toContain('could not mark');
    expect(tags()).toEqual(['front', 'item', 'back']);
  });

  it('失敗したら元に戻し、ロック・非表示・中身が増えたグループは変更前に断る', async () => {
    failEffect = true;
    expect((await go({ effect: 'blur' })).failed[0].message).toBe('boom');
    expect(tags()).toEqual(['front', 'item', 'back']);
    failEffect = false;
    await go({ effect: 'blur' });
    item.parent.pageItems.push(node('PathItem', item.parent));
    expect((await go({ effect: 'blur' })).failed[0].message).toContain('holds 2 objects');
    item.hidden = true;
    expect((await go({ effect: 'blur' })).failed[0].message).toContain('hidden');
    item.locked = true;
    expect((await go({ effect: 'blur' })).failed[0].message).toContain('locked');
  });
});

describe('fade_object', () => {
  it('end が start 以下なら Illustrator を呼ばない。doScript は使わない（無限ループに入ることがある）', async () => {
    const before = captured.calls;
    const r = await prepare(registerFade, { uuids: [A], start: 50, end: 50 });
    expect(r.isError).toBe(true);
    expect(captured.calls).toBe(before);
    await prepare(registerFade, { uuids: [A] });
    expect(captured.code).not.toMatch(/doScript|loadAction/);
  });

  it.each([
    ['right', '130 0 200 0'], ['left', '170 0 100 0'], ['down', '0 285 0 250'], ['up', '0 265 0 300'],
  ])('%s: 相互参照の位置が正しい PDF を作り、向きと濃さが合う', async (direction, axis) => {
    await prepare(registerFade, { uuids: [A] });
    const code = captured.code.slice(captured.code.indexOf('function fdNum'), captured.code.indexOf('// PDF を開き'));
    const pdf: string = vm.runInNewContext(`${code}; fdPdf([100, 300, 200, 250], ${JSON.stringify({ direction, start: 30, end: 100, end_opacity: 25 })}, true)`);
    expect(pdf).toContain(`/Coords[${axis}]`);
    expect(pdf).toContain('/C0[1]/C1[0.25]');
    const xref = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(xref, xref + 4)).toBe('xref');
    [...pdf.slice(xref).matchAll(/(\d{10}) 00000 n/g)].forEach((m, i) => {
      expect(pdf.slice(Number(m[1])).startsWith(`${i + 1} 0 obj`)).toBe(true);
    });
    for (const m of pdf.matchAll(/\/Length (\d+)>>\nstream\n([\s\S]*?)\nendstream/g)) expect(m[2]).toHaveLength(Number(m[1]));
  });
});
