/**
 * modify_object（グループへの塗り/線・段落設定）・get_colors・select_objects の JSX をフェイク DOM 上で検証する。
 * フェイクは GroupItem への fill 代入が素通りして偽成功する実機の構図を再現する。
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as fs from 'fs';
import * as path from 'path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/executor/jsx-runner.js', () => ({
  executeJsx: vi.fn().mockResolvedValue({}),
  executeJsxHeavy: vi.fn().mockResolvedValue({}),
}));

vi.mock('../../src/tools/session.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/tools/session.js')>();
  return { ...actual, resolveCoordinateSystem: vi.fn().mockResolvedValue('document') };
});

import { executeJsx } from '../../src/executor/jsx-runner.js';
import { register as registerModifyObject } from '../../src/tools/modify/modify-object.js';
import { register as registerReplaceColor } from '../../src/tools/modify/replace-color.js';
import { register as registerManageSwatches } from '../../src/tools/modify/manage-swatches.js';
import { register as registerSelectObjects } from '../../src/tools/modify/select-objects.js';
import { register as registerGetColors } from '../../src/tools/read/get-colors.js';
import { captureInputSchema } from './helpers/tool-schema.js';
import { mrapOnRead } from './helpers/fake-illustrator.js';

type Handler = (params: Record<string, unknown>) => Promise<unknown>;
type Result = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const commonJsx = fs.readFileSync(path.resolve(__dirname, '../../src/jsx/helpers/common.jsx'), 'utf-8');
const mockExecuteJsx = vi.mocked(executeJsx);

function captureHandler(register: (server: McpServer) => void): Handler {
  let handler: Handler | undefined;
  const server = {
    registerTool: vi.fn((_n: string, _c: unknown, h: Handler) => {
      handler = h;
    }),
  } as unknown as McpServer;
  register(server);
  if (!handler) throw new Error('not registered');
  return handler;
}

/** ツールハンドラを呼んで executeJsx に渡された JSX を取り出し、フェイク DOM 上で実行する */
async function runTool(
  register: (server: McpServer) => void,
  params: Record<string, unknown>,
  env: { doc?: unknown; findItem?: (uuid: string) => unknown; textFonts?: unknown },
): Promise<Result> {
  mockExecuteJsx.mockClear();
  await captureHandler(register)(params);
  const toolJsx = mockExecuteJsx.mock.calls[0][0] as string;
  const sentParams = mockExecuteJsx.mock.calls[0][1];
  const code = `
    var TextType = { POINTTEXT: 1, AREATEXT: 2, PATHTEXT: 3 };
    var StrokeCap = { BUTTENDCAP: "BUTT", ROUNDENDCAP: "ROUND", PROJECTINGENDCAP: "PROJECTING" };
    var BlendModes = { NORMAL: "B_NORMAL", MULTIPLY: "B_MULTIPLY", SOFTLIGHT: "B_SOFT" };
    var Justification = { LEFT: "J_LEFT", CENTER: "J_CENTER", RIGHT: "J_RIGHT" };
    var DocumentColorSpace = { CMYK: "DCS_CMYK", RGB: "DCS_RGB" };
    function CMYKColor() { this.typename = "CMYKColor"; }
    function RGBColor() { this.typename = "RGBColor"; }
    function GrayColor() { this.typename = "GrayColor"; }
    function NoColor() { this.typename = "NoColor"; }
    var app = { version: "30.0", documents: { length: 1 } };
    var __written = null;
    function File(p) {
      this.open = function() { return true; };
      this.write = function(c) { __written = c; };
      this.close = function() {};
    }
    ${commonJsx}
    var PARAMS_PATH = "params.json";
    var RESULT_PATH = "result.json";
    readParamsFile = function() { return __params; };
    if (__env.findItem) { findItemByUUID = __env.findItem; }
    app.activeDocument = __env.doc || {};
    if (__env.textFonts) { app.textFonts = __env.textFonts; }
    ${toolJsx}
    return jsonParse(__written);
  `;
  // eslint-disable-next-line no-new-func -- test-only: evaluating ES3 ExtendScript in Node (same pattern as common-helpers.test.ts)
  return new Function('__env', '__params', code)(env, sentParams) as Result; // NOSONAR
}

function cmyk(c: number, m: number, y: number, k: number) {
  return { typename: 'CMYKColor', cyan: c, magenta: m, yellow: y, black: k };
}
function rgb(r: number, g: number, b: number) {
  return { typename: 'RGBColor', red: r, green: g, blue: b };
}

const layer = { typename: 'Layer', name: 'Layer 1', visible: true, parent: { typename: 'Document' } };

function makePath(fill: unknown, extra: Record<string, unknown> = {}) {
  return {
    typename: 'PathItem',
    name: '',
    note: '',
    filled: !!fill,
    fillColor: fill,
    stroked: false,
    strokeColor: undefined as unknown,
    strokeWidth: 1,
    guides: false,
    clipping: false,
    hidden: false,
    parent: layer,
    geometricBounds: [0, 10, 10, 0],
    ...extra,
  };
}

function makeText(fill: unknown) {
  const ca: Record<string, unknown> = { fillColor: fill, strokeWeight: 0, size: 12, tracking: 0, autoLeading: true, leading: 14.4 };
  const range: Record<string, unknown> = { characterAttributes: ca, paragraphAttributes: { justification: 'J_LEFT' } };
  range.characters = [range];
  range.paragraphs = [range];
  return {
    typename: 'TextFrame',
    name: '',
    note: '',
    contents: 'SYNC',
    kind: 1,
    hidden: false,
    parent: layer,
    geometricBounds: [0, 10, 10, 0],
    textRange: range,
    textRanges: [range],
    characters: [range],
  };
}

function makeGroup(children: unknown[], typename = 'GroupItem') {
  const g: Record<string, unknown> = {
    typename,
    name: 'poster-bg',
    note: '',
    hidden: false,
    parent: layer,
    geometricBounds: [0, 10, 10, 0],
  };
  if (typename === 'CompoundPathItem') g.pathItems = children;
  else g.pageItems = children;
  return g;
}

const CMYK_RED = { type: 'cmyk', c: 0, m: 100, y: 100, k: 0 };

beforeEach(() => {
  mockExecuteJsx.mockClear();
});

describe('modify_object の破線・描画モード・段落のアキ', () => {
  const run = (item: unknown, properties: Record<string, unknown>) =>
    runTool(registerModifyObject, { uuid: 'x', properties, coordinate_system: 'document' }, { findItem: () => item });

  /** 実機と同じく、属性がすべて既定値になる代入を無視する段落 */
  function makeSpacedText(before: number, after: number) {
    const text = makeText(rgb(0, 0, 0));
    const v = { spaceBefore: before, spaceAfter: after };
    const pa = text.textRange.paragraphAttributes as Record<string, unknown>;
    for (const key of ['spaceBefore', 'spaceAfter'] as const) {
      Object.defineProperty(pa, key, {
        get: () => v[key],
        set: (n: number) => {
          const next = { ...v, [key]: Math.abs(n) < 0.005 ? 0 : n };
          if (next.spaceBefore !== 0 || next.spaceAfter !== 0) Object.assign(v, next);
        },
      });
    }
    return { text, v };
  }

  it('両方を 0 に戻しても、無視された側が残らない', async () => {
    const { text, v } = makeSpacedText(5, 9);
    const r = await run(text, { space_before: 0, space_after: 0 });
    expect(r.success).toBe(true);
    expect(v).toEqual({ spaceBefore: 0, spaceAfter: 0.01 });
    expect(r.verified.paragraphSpacing).toEqual({ before: 0, after: 0.01 });
  });

  it('段落の読み取りが内部エラーなら一度だけ読み直し、だめなら失敗にする', async () => {
    const once = makeSpacedText(5, 9);
    const attrs = once.text.textRange.paragraphAttributes;
    once.text.textRange.paragraphs = [{ paragraphAttributes: attrs }];
    mrapOnRead((once.text.textRange.paragraphs as object[])[0], 'paragraphAttributes', 1);
    await run(once.text, { space_before: 0, space_after: 0 });
    expect(once.v).toEqual({ spaceBefore: 0, spaceAfter: 0.01 });

    const always = makeSpacedText(5, 9);
    always.text.textRange.paragraphs = [mrapOnRead({ paragraphAttributes: always.text.textRange.paragraphAttributes }, 'paragraphAttributes')];
    const r = await run(always.text, { space_before: 0, space_after: 0 });
    expect(r.failed.map((f: Result) => f.property)).toContain('paragraph_spacing');
  });

  it('片方だけの指定では、もう片方を変えない', async () => {
    const { text, v } = makeSpacedText(5, 9);
    expect((await run(text, { space_after: 0 })).success).toBe(true);
    expect(v).toEqual({ spaceBefore: 5, spaceAfter: 0 });
    expect((await run(text, { space_before: 0 })).success).toBe(true);
    expect(v).toEqual({ spaceBefore: 0, spaceAfter: 0.01 });
  });

  it('テキスト以外への段落のアキは失敗にする', async () => {
    const r = await run(makePath(rgb(0, 0, 0)), { space_after: 4 });
    expect(r.success).toBe(false);
    expect(r.failed[0].property).toBe('paragraph_spacing');
  });

  it('描画モードを設定し、反映されなければ失敗にする', async () => {
    const path = makePath(rgb(0, 0, 0), { blendingMode: 'B_NORMAL' });
    const r = await run(path, { blending_mode: 'multiply' });
    expect(r.success).toBe(true);
    expect(r.verified.blendingMode).toBe('multiply');
    expect((await run(path, { blending_mode: 'normal' })).verified.blendingMode).toBe('normal');

    const fixed = makePath(rgb(0, 0, 0));
    Object.defineProperty(fixed, 'blendingMode', { get: () => 'B_NORMAL', set() {} });
    const f = await run(fixed, { blending_mode: 'multiply' });
    expect(f.success).toBe(false);
    expect(f.failed[0].property).toBe('blending_mode');
  });

  it('グループの破線はパスだけに設定し、テキストは警告する', async () => {
    const path = makePath(null, { stroked: true, strokeColor: rgb(0, 0, 0), strokeDashes: [] });
    const text = makeText(rgb(0, 0, 0));
    const r = await run(makeGroup([path, text]), { stroke: { dash: [12, 6], cap: 'round' } });
    expect(r.success).toBe(true);
    expect(path).toMatchObject({ strokeDashes: [12, 6], strokeCap: 'ROUND' });
    expect(r.warnings.join()).toContain('1 text object');
  });

  it('線のないパスの破線は見えないことを警告し、[] で実線に戻す', async () => {
    const path = makePath(null, { strokeDashes: [] });
    expect((await run(path, { stroke: { dash: [4] } })).warnings.join()).toContain('no visible stroke');
    const back = await run(path, { stroke: { dash: [] } });
    expect(back.warnings).toBeUndefined();
    expect((path as Record<string, unknown>).strokeDashes).toEqual([]);
  });
});

describe('modify_object の揃え', () => {
  /** 実機と同じく、属性がすべて既定値になる代入を無視する段落 */
  function makeAlignedText(justification: string, spaceAfter: number, frozen = false) {
    const text = makeText(rgb(0, 0, 0));
    const v: Record<string, unknown> = { justification, spaceAfter };
    const pa = text.textRange.paragraphAttributes as Record<string, unknown>;
    for (const key of ['justification', 'spaceAfter']) {
      Object.defineProperty(pa, key, {
        get: () => v[key],
        set: (n: unknown) => {
          const next = { ...v, [key]: n };
          if (!frozen && (next.justification !== 'J_LEFT' || next.spaceAfter !== 0)) Object.assign(v, next);
        },
      });
    }
    return { text, v };
  }
  const align = (text: unknown, justification: string) =>
    runTool(registerModifyObject, { uuid: 't', properties: { justification }, coordinate_system: 'document' }, { findItem: () => text });

  it('中央揃えだけの段落も left に戻す', async () => {
    const { text, v } = makeAlignedText('J_CENTER', 0);
    const r = await align(text, 'left');
    expect(r.success).toBe(true);
    expect(r.verified.justification).toBe('left');
    expect(v).toEqual({ justification: 'J_LEFT', spaceAfter: 0.01 });
  });

  it('既に段落後のアキがあれば、その値を変えない', async () => {
    const { text, v } = makeAlignedText('J_CENTER', 6);
    expect((await align(text, 'left')).success).toBe(true);
    expect(v).toEqual({ justification: 'J_LEFT', spaceAfter: 6 });
  });

  it('中央・右揃えではアキに触らない', async () => {
    const { text, v } = makeAlignedText('J_LEFT', 0);
    expect((await align(text, 'right')).success).toBe(true);
    expect(v).toEqual({ justification: 'J_RIGHT', spaceAfter: 0 });
  });

  it('それでも反映されなければ失敗にする', async () => {
    const { text } = makeAlignedText('J_CENTER', 0, true);
    const r = await align(text, 'left');
    expect(r.success).toBe(false);
    expect(r.failed[0].property).toBe('justification');
  });

  /** 2 段落目の読み取りが最初の times 回だけ失敗する。1 段落目は反映済み、2 段落目は中央のまま */
  function makeTwoParagraphs(error: Error, times: number) {
    const { text, v } = makeAlignedText('J_CENTER', 0);
    const stuck = text.textRange.paragraphAttributes;
    const second = {
      get paragraphAttributes() {
        if (times-- > 0) throw error;
        return stuck;
      },
    };
    text.textRange.paragraphs = [{ paragraphAttributes: { justification: 'J_LEFT', spaceAfter: 0 } }, second];
    return { text, v };
  }
  const mrap = () => Object.assign(new Error("an Illustrator error occurred: 1346458189 ('MRAP')"), { number: 1200 });

  it('段落の読み取りが一度だけ内部エラーになったら、読み直して揃える', async () => {
    const { text, v } = makeTwoParagraphs(mrap(), 1);
    expect((await align(text, 'left')).success).toBe(true);
    expect(v.justification).toBe('J_LEFT');
  });

  it('読み直しても内部エラーなら、中央のままかもしれないので失敗にする', async () => {
    const { text, v } = makeTwoParagraphs(mrap(), Infinity);
    const r = await align(text, 'left');
    expect(v.justification).toBe('J_CENTER');
    expect(r.success).toBe(false);
    expect(r.failed[0].property).toBe('justification');
    expect(r.failed[0].message).toContain('1 paragraph(s) could not be checked');
  });

  it('空の段落（Illegal Argument）は飛ばして成功にする', async () => {
    const { text } = makeTwoParagraphs(new Error('Illegal Argument'), Infinity);
    expect((await align(text, 'left')).success).toBe(true);
  });
});

describe('modify_object の contents の改行', () => {
  it.each([
    ['a\\nb', 'a\rb'], ['a\nb', 'a\rb'], ['a\r\nb', 'a\rb'], ['a\\n\nb', 'a\r\rb'], ['plain', 'plain'],
  ])('%j → %j', async (contents, expected) => {
    const text = makeText(rgb(0, 0, 0));
    await runTool(registerModifyObject, { uuid: 't', properties: { contents }, coordinate_system: 'document' }, { findItem: () => text });
    expect(text.contents).toBe(expected);
  });
});

describe('modify_object fill/stroke on containers', () => {
  it('paints every descendant path/text of a group instead of the group itself', async () => {
    const p1 = makePath(rgb(10, 20, 30));
    const p2 = makePath(rgb(10, 20, 30));
    const inner = makePath(rgb(1, 2, 3));
    const compound = makeGroup([inner], 'CompoundPathItem');
    const text = makeText(rgb(0, 0, 0));
    const nested = makeGroup([p2, compound, text]);
    const clip = makePath(null, { clipping: true });
    const placed = { typename: 'PlacedItem', parent: layer };
    const group = makeGroup([clip, p1, nested, placed]);

    const r = await runTool(
      registerModifyObject,
      { uuid: 'g', properties: { fill: CMYK_RED }, coordinate_system: 'document' },
      { findItem: () => group },
    );

    expect(r.success).toBe(true);
    expect(r.painted.fill).toEqual({ targets: 4, changed: 4 });
    for (const p of [p1, p2, inner]) {
      expect(p.fillColor).toMatchObject({ typename: 'CMYKColor', cyan: 0, magenta: 100, yellow: 100, black: 0 });
      expect(p.filled).toBe(true);
    }
    expect(text.textRange.characterAttributes.fillColor).toMatchObject({ typename: 'CMYKColor', magenta: 100 });
    // クリッピングパスは塗らない・グループ自身にも代入しない
    expect(clip.filled).toBe(false);
    expect(group.fillColor).toBeUndefined();
    // 検証値はグループ自身の（存在しない）fill ではなく子の実際の色
    expect(r.verified.fill).toBeUndefined();
    expect(r.verified.descendantCount).toBe(4);
    expect(r.verified.descendantFills).toEqual([{ type: 'cmyk', c: 0, m: 100, y: 100, k: 0, count: 4 }]);
    expect(r.warnings.join(' ')).toMatch(/skipped 1 clipping path, 1 PlacedItem/);
  });

  it('reports failure when a descendant silently ignores the new color', async () => {
    const ok = makePath(rgb(10, 20, 30));
    const stuck = makePath(rgb(10, 20, 30));
    Object.defineProperty(stuck, 'fillColor', { get: () => rgb(10, 20, 30), set: () => {} });
    const group = makeGroup([ok, stuck]);

    const r = await runTool(
      registerModifyObject,
      { uuid: 'g', properties: { fill: CMYK_RED }, coordinate_system: 'document' },
      { findItem: () => group },
    );

    expect(r.success).toBe(false);
    // 失敗は {property, message} で返る（"fill: ..." の文字列連結ではない）
    const failed = r.failed as Array<{ property: string; message: string }>;
    expect(failed.some((f) => f.property === 'fill' && /1 of 2 objects did not take the requested value/.test(f.message))).toBe(true);
    expect(r.painted.fill.changed).toBe(1);
    expect(r.verified.descendantFills).toHaveLength(2);
  });

  it('reports failure when painting a descendant throws (e.g. locked)', async () => {
    const locked = makePath(rgb(10, 20, 30));
    Object.defineProperty(locked, 'fillColor', {
      get: () => rgb(10, 20, 30),
      set: () => {
        throw new Error('Target layer cannot be modified');
      },
    });
    const r = await runTool(
      registerModifyObject,
      { uuid: 'g', properties: { fill: CMYK_RED }, coordinate_system: 'document' },
      { findItem: () => makeGroup([locked]) },
    );
    expect(r.success).toBe(false);
    const failed = r.failed as Array<{ property: string; message: string }>;
    expect(failed[0].property).toBe('fill');
    expect(failed[0].message).toMatch(/failed on 1 of 1 objects \(e\.g\. Target layer cannot be modified\)/);
  });

  it('applies stroke recursively to group descendants', async () => {
    const p1 = makePath(null);
    const group = makeGroup([p1, makeGroup([makePath(null)])]);
    const r = await runTool(
      registerModifyObject,
      { uuid: 'g', properties: { stroke: { color: CMYK_RED, width: 2 } }, coordinate_system: 'document' },
      { findItem: () => group },
    );
    expect(r.success).toBe(true);
    expect(r.painted.stroke).toEqual({ targets: 2, changed: 2 });
    expect(p1.stroked).toBe(true);
    expect(p1.strokeWidth).toBe(2);
    expect(r.verified.descendantStrokes).toEqual([{ type: 'cmyk', c: 0, m: 100, y: 100, k: 0, count: 2 }]);
  });

  it('fails instead of faking success when the object cannot take a fill', async () => {
    const placed = { typename: 'PlacedItem', name: '', parent: layer, geometricBounds: [0, 10, 10, 0] };
    const r = await runTool(
      registerModifyObject,
      { uuid: 'p', properties: { fill: CMYK_RED }, coordinate_system: 'document' },
      { findItem: () => placed },
    );
    expect(r.success).toBe(false);
    const failed = r.failed as Array<{ property: string; message: string }>;
    expect(failed[0].message).toMatch(/no path or text object to paint/);
    expect((placed as Record<string, unknown>).fillColor).toBeUndefined();
  });

  it('paints a text frame via its character attributes', async () => {
    const text = makeText(rgb(0, 0, 0));
    const r = await runTool(
      registerModifyObject,
      { uuid: 't', properties: { fill: CMYK_RED }, coordinate_system: 'document' },
      { findItem: () => text },
    );
    expect(r.success).toBe(true);
    expect(text.textRange.characterAttributes.fillColor).toMatchObject({ typename: 'CMYKColor', magenta: 100 });
    expect(r.verified.fill).toEqual({ type: 'cmyk', c: 0, m: 100, y: 100, k: 0 });
  });
});

describe('modify_object paragraph controls', () => {
  it('sets justification and fixed leading and reports them read back', async () => {
    const text = makeText(rgb(0, 0, 0));
    const r = await runTool(
      registerModifyObject,
      { uuid: 't', properties: { justification: 'center', leading: 24 }, coordinate_system: 'document' },
      { findItem: () => text },
    );
    expect(r.success).toBe(true);
    expect(text.textRange.paragraphAttributes.justification).toBe('J_CENTER');
    expect(text.textRange.characterAttributes.autoLeading).toBe(false);
    expect(text.textRange.characterAttributes.leading).toBe(24);
    expect(r.verified).toMatchObject({ justification: 'center', autoLeading: false, leading: 24 });
  });

  it('行送り・揃えを読み返せなければ（MRAP）、値を省いて成功にせず失敗にする', async () => {
    const text = makeText(rgb(0, 0, 0));
    const ca = text.textRange.characterAttributes as Record<string, unknown>;
    // 書き込みは通るが、読み返しは失敗し続ける
    let leading = 14.4;
    Object.defineProperty(ca, 'leading', {
      configurable: true,
      get: () => { const e = new Error("an Illustrator error occurred: 1346458189 ('MRAP')") as Error & { number: number }; e.number = 1200; throw e; },
      set: (v: number) => { leading = v; },
    });
    mrapOnRead(text.textRange.paragraphAttributes as object, 'justification');
    const r = await runTool(
      registerModifyObject,
      { uuid: 't', properties: { justification: 'center', leading: 24 }, coordinate_system: 'document' },
      { findItem: () => text },
    );
    expect(leading).toBe(24);
    expect(r.success).toBe(false);
    // 失敗は failed: [{property, message}] で返る（errors の文字列配列ではない）
    const failed = r.failed as Array<{ property: string; message: string }>;
    expect(failed.some((f) => /could not read back leading/.test(f.message))).toBe(true);
    expect(failed.some((f) => /could not read back justification/.test(f.message))).toBe(true);
    expect(r.verified.leading).toBeUndefined();
  });

  it('文字属性を変えていなければ、読み返しの失敗は verified.textReadError に出すだけで失敗にしない', async () => {
    const text = makeText(rgb(0, 0, 0));
    mrapOnRead(text.textRange.characterAttributes as object, 'size');
    const r = await runTool(
      registerModifyObject,
      { uuid: 't', properties: { opacity: 50 }, coordinate_system: 'document' },
      { findItem: () => text },
    );
    expect(r.success).toBe(true);
    expect(r.verified.textReadError).toContain('MRAP');
  });

  it('switches back to auto leading', async () => {
    const text = makeText(rgb(0, 0, 0));
    text.textRange.characterAttributes.autoLeading = false;
    const r = await runTool(
      registerModifyObject,
      { uuid: 't', properties: { leading: 'auto' }, coordinate_system: 'document' },
      { findItem: () => text },
    );
    expect(r.success).toBe(true);
    expect(text.textRange.characterAttributes.autoLeading).toBe(true);
  });

  it('validates justification and leading in the schema', () => {
    const schema = captureInputSchema(registerModifyObject);
    const ok = (properties: Record<string, unknown>) => schema.safeParse({ uuid: 'u', properties }).success;
    expect(ok({ justification: 'right', leading: 18 })).toBe(true);
    expect(ok({ leading: 'auto' })).toBe(true);
    expect(ok({ justification: 'justify' })).toBe(false);
    expect(ok({ leading: 0 })).toBe(false);
    expect(ok({ leading: 'tight' })).toBe(false);
  });
});

describe('modify_object font_name (exact name only)', () => {
  const fonts = Object.assign([{ name: 'HelveticaNeue-Bold', family: 'Helvetica Neue' }], {
    getByName(n: string) {
      const f = this.find((x: { name: string }) => x.name === n);
      if (!f) throw new Error('No such element');
      return f;
    },
  });

  it('modifies nothing and returns font_candidates when the font is not an exact name', async () => {
    const text = makeText(rgb(0, 0, 0));
    const r = await runTool(
      registerModifyObject,
      { uuid: 't', properties: { font_name: 'Helvetica', font_size: 30 }, coordinate_system: 'document' },
      { findItem: () => text, textFonts: fonts },
    );
    expect(r.error).toBe(true);
    expect(r.message).toContain('Nothing was modified');
    expect(r.font_candidates).toEqual([{ name: 'HelveticaNeue-Bold', family: 'Helvetica Neue' }]);
    expect(text.textRange.characterAttributes.size).toBe(12);
  });

  it('applies an exact font name', async () => {
    const text = makeText(rgb(0, 0, 0));
    const r = await runTool(
      registerModifyObject,
      { uuid: 't', properties: { font_name: 'HelveticaNeue-Bold' }, coordinate_system: 'document' },
      { findItem: () => text, textFonts: fonts },
    );
    expect(r.success).toBe(true);
    expect((text.textRange.characterAttributes.textFont as { name: string }).name).toBe('HelveticaNeue-Bold');
  });
});

describe('color-mode mismatch warnings on modify tools', () => {
  it('modify_object warns when an RGB fill is given in a CMYK document', async () => {
    const p = makePath(cmyk(0, 0, 0, 100));
    const r = await runTool(
      registerModifyObject,
      { uuid: 'p', properties: { fill: { type: 'rgb', r: 0, g: 0, b: 0 } }, coordinate_system: 'document' },
      { findItem: () => p, doc: { documentColorSpace: 'DCS_CMYK' } },
    );
    const w = (r.warnings as string[]).find((x) => x.includes('Color mode mismatch'));
    expect(w).toContain('rgb(0,0,0)');
    expect(w).toContain('verified.fill');
  });

  it('manage_swatches warns on add in a mismatched document', async () => {
    const doc = {
      documentColorSpace: 'DCS_CMYK',
      swatches: Object.assign([] as unknown[], {
        add() {
          const sw = { name: '', color: null };
          (this as unknown[]).push(sw);
          return sw;
        },
      }),
    };
    const r = await runTool(
      registerManageSwatches,
      { action: 'add', name: 'Brand', color: { type: 'rgb', r: 255, g: 0, b: 0 } },
      { doc },
    );
    expect(r.success).toBe(true);
    expect(r.warnings[0]).toContain('rgb(255,0,0)');
    expect(r.warnings[0]).not.toContain('verified.fill');
  });
});

describe('replace_color', () => {
  function textWithRanges(fills: unknown[], strokes: Array<{ color: unknown; weight: number }> = []) {
    const ranges = fills.map((f, i) => ({
      characterAttributes: {
        fillColor: f,
        strokeColor: strokes[i]?.color ?? { typename: 'NoColor' },
        strokeWeight: strokes[i]?.weight ?? 0,
      },
    }));
    return { typename: 'TextFrame', textRanges: ranges };
  }

  it('replaces matching character colors in text, range by range, and counts frames', async () => {
    const tf = textWithRanges([cmyk(0, 100, 100, 0), cmyk(0, 0, 0, 100)]);
    const untouched = textWithRanges([cmyk(0, 0, 0, 100)]);
    const path = makePath(cmyk(0, 100, 100, 0));
    const doc = { documentColorSpace: 'DCS_CMYK', pathItems: [path], textFrames: [tf, untouched] };
    const r = await runTool(
      registerReplaceColor,
      { from_color: CMYK_RED, to_color: { type: 'cmyk', c: 0, m: 0, y: 0, k: 50 } },
      { doc },
    );
    expect(r.success).toBe(true);
    expect(r.replacedCount).toBe(1);
    expect(r.textFramesChanged).toBe(1);
    expect(tf.textRanges[0].characterAttributes.fillColor).toMatchObject({ typename: 'CMYKColor', black: 50 });
    expect(tf.textRanges[1].characterAttributes.fillColor).toMatchObject({ black: 100 });
    expect(r.warnings).toBeUndefined();
  });

  it('文字色の読み取りが MRAP なら、そのフレームを failed に出して success: false にする', async () => {
    const tf = textWithRanges([cmyk(0, 100, 100, 0)]) as { typename: string; textRanges: Array<Record<string, unknown>> };
    mrapOnRead(tf.textRanges[0].characterAttributes as object, 'fillColor');
    const doc = { documentColorSpace: 'DCS_CMYK', pathItems: [], textFrames: [tf] };
    const r = await runTool(
      registerReplaceColor,
      { from_color: CMYK_RED, to_color: { type: 'cmyk', c: 0, m: 0, y: 0, k: 50 } },
      { doc },
    );
    expect(r.success).toBe(false);
    expect(r.failedCount).toBe(1);
    expect(r.failed[0]).toMatchObject({ attribute: 'text' });
    expect(r.failed[0].message).toContain('MRAP');
  });

  // target: "both" で塗りを書いた直後に同じ characterAttributes から線を読むと、
  // 結合で無効になった範囲を触って MRAP になる。属性ごとにパスを分けたことの回帰テスト。
  // 実機では結合すると範囲オブジェクトが差し替わるため、取り直せば有効なものが得られる
  it('does not read back a characterAttributes it just wrote to (target: both)', async () => {
    const ranges: Array<{ characterAttributes: Record<string, unknown> }> = [];
    const dead = new Set<unknown>();
    // 塗りと線の両方を置換対象にし、どちらを書いても参照が無効になるようにする。
    // 線側を NoColor にしていると「線を書いた後に参照を使い回す」退行を検出できない
    const makeRange = (
      fill: unknown,
      stroke: unknown,
      strokeWeight: number,
    ): { characterAttributes: Record<string, unknown> } => {
      const attrs: Record<string, unknown> = {};
      const guard = (): void => {
        if (dead.has(attrs)) throw new Error("an Illustrator error occurred: 1346458189 ('MRAP')");
      };
      const replaceSelf = (nextFill: unknown, nextStroke: unknown): void => {
        dead.add(attrs);
        const idx = ranges.findIndex((r) => r.characterAttributes === attrs);
        ranges[idx] = makeRange(nextFill, nextStroke, strokeWeight);
      };
      Object.defineProperty(attrs, 'fillColor', {
        get: () => { guard(); return fill; },
        // 書いた時点でこの範囲オブジェクトは無効になり、コレクション上は別オブジェクトに差し替わる
        set: (v) => { guard(); replaceSelf(v, stroke); },
      });
      Object.defineProperty(attrs, 'strokeColor', {
        get: () => { guard(); return stroke; },
        set: (v) => { guard(); replaceSelf(fill, v); },
      });
      Object.defineProperty(attrs, 'strokeWeight', { get: () => { guard(); return strokeWeight; } });
      return { characterAttributes: attrs };
    };
    ranges.push(makeRange(cmyk(0, 100, 100, 0), cmyk(0, 100, 100, 0), 1));
    const tf = { typename: 'TextFrame', textRanges: ranges };
    const doc = { documentColorSpace: 'DCS_CMYK', pathItems: [], textFrames: [tf] };
    const r = await runTool(
      registerReplaceColor,
      { from_color: CMYK_RED, to_color: { type: 'cmyk', c: 0, m: 0, y: 0, k: 50 }, target: 'both' },
      { doc },
    );
    // 書いた範囲を読み直さないので MRAP にならず、置換が成立する
    expect(r.error).toBeUndefined();
    expect(r.textFramesChanged).toBe(1);
  });

  it('survives ranges merging as colors change (textRanges is a live collection)', async () => {
    // 実機では色を変えた範囲が同色の隣と結合し、前から回すと存在しない範囲に触れて MRAP になる
    const ranges: Array<{ characterAttributes: Record<string, unknown> }> = [];
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    // 結合で消えた範囲のオブジェクトに触ると例外（実機の MRAP 相当）
    const dead = new Set<unknown>();
    const kill = (i: number) => dead.add(ranges.splice(i, 1)[0].characterAttributes);
    const makeRange = (fill: unknown) => {
      const attrs: Record<string, unknown> = { strokeColor: { typename: 'NoColor' }, strokeWeight: 0 };
      let value = fill;
      Object.defineProperty(attrs, 'fillColor', {
        get: () => {
          if (dead.has(attrs)) throw new Error("an Illustrator error occurred: 1346458189 ('MRAP')");
          return value;
        },
        set: (v) => {
          value = v;
          const i = ranges.findIndex((r) => r.characterAttributes === attrs);
          if (ranges[i + 1] && same(ranges[i + 1].characterAttributes.fillColor, v)) kill(i + 1);
          if (i > 0 && same(ranges[i - 1].characterAttributes.fillColor, v)) kill(i);
        },
      });
      return { characterAttributes: attrs };
    };
    // 赤・黒・赤 → 黒 50% にすると 3 範囲が段階的に結合する
    ranges.push(makeRange(cmyk(0, 100, 100, 0)), makeRange(cmyk(0, 0, 0, 50)), makeRange(cmyk(0, 100, 100, 0)));
    const tf = { typename: 'TextFrame', textRanges: ranges };
    const doc = { documentColorSpace: 'DCS_CMYK', pathItems: [], textFrames: [tf] };
    const r = await runTool(
      registerReplaceColor,
      { from_color: CMYK_RED, to_color: { type: 'cmyk', c: 0, m: 0, y: 0, k: 50 } },
      { doc },
    );
    expect(r.success).toBe(true);
    expect(r.textFramesChanged).toBe(1);
    expect(ranges).toHaveLength(1);
  });

  it('ignores text strokes with zero weight and respects target', async () => {
    const tf = textWithRanges(
      [cmyk(0, 100, 100, 0), cmyk(0, 0, 0, 100)],
      [{ color: cmyk(0, 100, 100, 0), weight: 0 }, { color: cmyk(0, 100, 100, 0), weight: 1 }],
    );
    const doc = { documentColorSpace: 'DCS_CMYK', pathItems: [], textFrames: [tf] };
    const r = await runTool(
      registerReplaceColor,
      { from_color: CMYK_RED, to_color: { type: 'cmyk', c: 0, m: 0, y: 0, k: 50 }, target: 'stroke' },
      { doc },
    );
    expect(r.textFramesChanged).toBe(1);
    expect(tf.textRanges[0].characterAttributes.fillColor).toMatchObject({ magenta: 100 });
    expect(tf.textRanges[0].characterAttributes.strokeColor).toMatchObject({ magenta: 100 });
    expect(tf.textRanges[1].characterAttributes.strokeColor).toMatchObject({ black: 50 });
  });

  it('warns when to_color does not match the document color mode', async () => {
    const doc = { documentColorSpace: 'DCS_CMYK', pathItems: [makePath(cmyk(0, 100, 100, 0))], textFrames: [] };
    const r = await runTool(
      registerReplaceColor,
      { from_color: CMYK_RED, to_color: { type: 'rgb', r: 0, g: 0, b: 0 } },
      { doc },
    );
    expect(r.replacedCount).toBe(1);
    expect(r.warnings[0]).toContain('rgb(0,0,0)');
  });
});

describe('get_colors used colors', () => {
  it('deduplicates used colors and counts usages', async () => {
    const pathItems = [
      makePath(rgb(10, 20, 30)),
      makePath(rgb(10, 20, 30)),
      makePath(rgb(10, 20, 30)),
      makePath(cmyk(0, 0, 0, 100)),
    ];
    const doc = {
      documentColorSpace: 'DCS_CMYK',
      swatches: [],
      gradients: [],
      patterns: [],
      spots: [],
      pathItems,
      textFrames: [makeText(cmyk(0, 0, 0, 100))],
      meshItems: [],
    };
    const r = await runTool(registerGetColors, { include_swatches: false }, { doc });
    expect(r.usedFillColors).toEqual([
      { type: 'rgb', r: 10, g: 20, b: 30, count: 3 },
      { type: 'cmyk', c: 0, m: 0, y: 0, k: 100, count: 2 },
    ]);
    expect(r.usedStrokeColors).toEqual([]);
  });
});

describe('get_colors: 文字色を読めなかったテキスト', () => {
  it('数から黙って落とさず、部分失敗（success: false）にする', async () => {
    const broken = makeText(cmyk(0, 0, 0, 100));
    mrapOnRead((broken.textRange.characters as object[])[0], 'characterAttributes');
    const doc = {
      documentColorSpace: 'DCS_CMYK', swatches: [], gradients: [], patterns: [], spots: [],
      pathItems: [makePath(rgb(10, 20, 30))], textFrames: [makeText(cmyk(0, 0, 0, 100)), broken], meshItems: [],
    };
    const r = await runTool(registerGetColors, { include_swatches: false }, { doc });
    expect(r.success).toBe(false);
    expect(r.textReadFailures.count).toBe(1);
    expect(r.usedFillColors).toEqual([
      { type: 'rgb', r: 10, g: 20, b: 30, count: 1 },
      { type: 'cmyk', c: 0, m: 0, y: 0, k: 100, count: 1 },
    ]);
  });
});

describe('select_objects', () => {
  it('returns the UUID, not the raw note with memo/meta', async () => {
    const uuid = '12345678-1234-4234-8234-123456789abc';
    const item = makePath(null, { note: uuid + ' logo mark::ai-mcp:rot=15', name: 'logo' });
    const doc: Record<string, unknown> = { selection: [] };
    const r = await runTool(registerSelectObjects, { uuids: [uuid] }, { doc, findItem: () => item });
    expect(r.verified.selection).toEqual([{ uuid, name: 'logo', type: 'path' }]);
  });
});
