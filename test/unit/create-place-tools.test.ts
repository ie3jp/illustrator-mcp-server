/**
 * 作成・配置系ツールの JSX を fake-illustrator 上で検証する。
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/executor/jsx-runner.js', () => ({
  executeJsx: vi.fn().mockResolvedValue({}),
  executeJsxHeavy: vi.fn().mockResolvedValue({}),
}));

vi.mock('../../src/tools/session.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/tools/session.js')>();
  return {
    ...actual,
    // CMYK 文書の自動判定（document）を模す
    resolveCoordinateSystem: vi.fn(async (explicit?: string) => explicit ?? 'document'),
  };
});

import { executeJsx, executeJsxHeavy } from '../../src/executor/jsx-runner.js';
import { register as registerCreateRectangle } from '../../src/tools/modify/create-rectangle.js';
import { register as registerCreateTextFrame } from '../../src/tools/modify/create-text-frame.js';
import { register as registerCreatePathText } from '../../src/tools/modify/create-path-text.js';
import { register as registerCreateGradient } from '../../src/tools/modify/create-gradient.js';
import { register as registerDuplicateObjects } from '../../src/tools/modify/duplicate-objects.js';
import { register as registerPlaceSymbol } from '../../src/tools/modify/place-symbol.js';
import { register as registerPlaceImage } from '../../src/tools/modify/place-image.js';
import { register as registerImportSvg } from '../../src/tools/modify/import-svg-as-editable.js';
import { register as registerPlaceColorChips } from '../../src/tools/modify/place-color-chips.js';
import { register as registerPlaceStyleGuide } from '../../src/tools/modify/place-style-guide.js';
import { colorSchema } from '../../src/tools/modify/shared.js';
import { captureInputSchema } from './helpers/tool-schema.js';
import {
  type Fake,
  makeApp,
  makeDoc,
  makeGroup,
  makeItem,
  makeLayer,
  makeTextFrame,
  mrapOnRead,
  runToolJsx,
  fakeTags,
  rejectTagWrites,
  tagValue,
} from './helpers/fake-illustrator.js';

type ToolHandler = (params: Record<string, unknown>) => Promise<unknown>;

function captureToolHandler(register: (server: McpServer) => void): ToolHandler {
  let handler: ToolHandler | undefined;
  const server = {
    registerTool: vi.fn((_n: string, _c: unknown, h: ToolHandler) => {
      handler = h;
    }),
  } as unknown as McpServer;
  register(server);
  if (!handler) throw new Error('Tool handler was not registered');
  return handler;
}

const mockExecuteJsx = vi.mocked(executeJsx);
const mockExecuteJsxHeavy = vi.mocked(executeJsxHeavy);

/** ハンドラを呼んで、executeJsx / executeJsxHeavy に渡された JSX と params を返す */
async function captureCall(register: (server: McpServer) => void, params: Record<string, unknown>) {
  mockExecuteJsx.mockClear();
  mockExecuteJsxHeavy.mockClear();
  await captureToolHandler(register)(params);
  const call = mockExecuteJsx.mock.calls[0] ?? mockExecuteJsxHeavy.mock.calls[0];
  if (!call) throw new Error('executeJsx was not called');
  return {
    jsx: call[0] as string,
    params: call[1] as Record<string, unknown>,
    heavy: mockExecuteJsxHeavy.mock.calls.length > 0,
  };
}

/** register → JSX 捕捉 → fake app 上で実行 */
async function runTool(
  register: (server: McpServer) => void,
  params: Record<string, unknown>,
  app: ReturnType<typeof makeApp>,
) {
  const { jsx, params: resolved } = await captureCall(register, params);
  return runToolJsx(jsx, resolved, app);
}

const UUID_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const UUID_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const UUID_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const UUID_MISSING = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

beforeEach(() => {
  vi.clearAllMocks();
});

// ─── shared.ts: 色 ───────────────────────────────────────────────

describe('color schema ranges (T11-6)', () => {
  it('rejects out-of-range RGB / CMYK components', () => {
    expect(colorSchema.safeParse({ type: 'rgb', r: -1, g: 0, b: 0 }).success).toBe(false);
    expect(colorSchema.safeParse({ type: 'rgb', r: 0, g: 0, b: 256 }).success).toBe(false);
    expect(colorSchema.safeParse({ type: 'cmyk', c: 0, m: 0, y: 0, k: 101 }).success).toBe(false);
    expect(colorSchema.safeParse({ type: 'cmyk', c: -5, m: 0, y: 0, k: 0 }).success).toBe(false);
  });

  it('accepts boundary values', () => {
    expect(colorSchema.safeParse({ type: 'rgb', r: 0, g: 128, b: 255 }).success).toBe(true);
    expect(colorSchema.safeParse({ type: 'cmyk', c: 0, m: 0, y: 0, k: 100 }).success).toBe(true);
  });
});

// 単一オブジェクトの作成系だけ success を返しておらず、LLM から見て
// 「成功したか」の判定方法がツールごとに違っていた（他の modify ツールは success を返す）
describe('作成系ツールの結果の形', () => {
  it('create_rectangle は success: true を返す', async () => {
    const r = await runTool(registerCreateRectangle, { x: 0, y: 0, width: 10, height: 10 }, makeApp(makeDoc()));
    expect(r.success).toBe(true);
    expect(r.uuid).toBeTruthy();
  });

  it('create_text_frame は success: true を返す', async () => {
    const r = await runTool(registerCreateTextFrame, { x: 0, y: 0, contents: 'x' }, makeApp(makeDoc()));
    expect(r.success).toBe(true);
    expect(r.uuid).toBeTruthy();
  });

  it('create_path_text は success: true を返す', async () => {
    const doc = makeDoc();
    const r = await runTool(registerCreatePathText, { uuid: 'missing', contents: 'x' }, makeApp(doc));
    // パスが見つからないのでエラーになるが、成功時と同じく success フィールドで判定できる形であること
    expect(r.success === true || r.error === true).toBe(true);
  });
});

describe('createColor color-mode mismatch (T11-7)', () => {
  it('warns when an RGB color is given to a CMYK document', async () => {
    const doc = makeDoc({ colorSpace: 'cmyk' });
    const r = await runTool(registerCreateRectangle, {
      x: 0, y: 0, width: 10, height: 10, fill: { type: 'rgb', r: 0, g: 0, b: 0 },
    }, makeApp(doc));
    expect(r.uuid).toBeTruthy();
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain('rgb(0,0,0)');
    expect(r.warnings[0]).toContain('CMYK document');
  });

  it('does not warn when the color matches the document mode', async () => {
    const doc = makeDoc({ colorSpace: 'cmyk' });
    const r = await runTool(registerCreateRectangle, {
      x: 0, y: 0, width: 10, height: 10, fill: { type: 'cmyk', c: 0, m: 0, y: 0, k: 100 },
    }, makeApp(doc));
    expect(r.warnings).toBeUndefined();
  });
});

// ─── create_text_frame / create_path_text ───────────────────────

describe('create_text_frame (T11-5, B, C)', () => {
  it('returns an error and creates nothing when the font is not found', async () => {
    const doc = makeDoc();
    const layer = doc.layers[0];
    const r = await runTool(registerCreateTextFrame, {
      x: 0, y: 0, contents: 'Hello', font_name: 'Helvetica',
    }, makeApp(doc, [{ name: 'Helvetica-Bold', family: 'Helvetica' }]));
    expect(r.error).toBe(true);
    expect(r.uuid).toBeUndefined();
    expect(r.message).toContain('not found');
    expect(r.font_candidates).toEqual([{ name: 'Helvetica-Bold', family: 'Helvetica' }]);
    expect(layer.pageItems).toHaveLength(0);
  });

  it('applies an exact font, justification and fixed leading', async () => {
    const doc = makeDoc();
    const r = await runTool(registerCreateTextFrame, {
      x: 0, y: 0, contents: 'A\nB', font_name: 'Helvetica-Bold', justification: 'right', leading: 14,
    }, makeApp(doc, [{ name: 'Helvetica-Bold', family: 'Helvetica' }]));
    expect(r.error).toBeUndefined();
    const tf = doc.layers[0].pageItems[0];
    expect(tf.textRange.characterAttributes.textFont.name).toBe('Helvetica-Bold');
    expect(tf.textRange.paragraphAttributes.justification).toBe('RIGHT');
    expect(tf.textRange.characterAttributes.autoLeading).toBe(false);
    expect(tf.textRange.characterAttributes.leading).toBe(14);
  });

  it('leaves auto leading alone when leading is omitted', async () => {
    const doc = makeDoc();
    await runTool(registerCreateTextFrame, { x: 0, y: 0, contents: 'A' }, makeApp(doc));
    const tf = doc.layers[0].pageItems[0];
    expect(tf.textRange.characterAttributes.autoLeading).toBe(true);
    expect(tf.textRange.paragraphAttributes.justification).toBeUndefined();
  });

  it('作成後に文字属性を読み返せなければ、作成済みであることを添えて失敗にする（verified.fill を黙って省かない）', async () => {
    const doc = makeDoc();
    const layer = doc.layers[0];
    const pointText = layer.textFrames.pointText;
    // 作成されたフレームの文字サイズを読むと MRAP（書き込みは通る）
    layer.textFrames.pointText = (p: number[]) => {
      const tf = pointText(p);
      mrapOnRead(tf.textRange.characterAttributes, 'size');
      return tf;
    };
    const r = await runTool(registerCreateTextFrame, { x: 0, y: 0, contents: 'Hello', font_size: 18 }, makeApp(doc));
    expect(r.success).toBe(false);
    expect(r.created).toBe(true);
    expect(r.uuid).toBeTruthy();
    expect(r.message).toContain(r.uuid);
    expect(r.verified.textReadError).toContain('MRAP');
    expect(layer.pageItems).toHaveLength(1);
  });

  it('一時的な MRAP は読み直して検証できる', async () => {
    const doc = makeDoc();
    const layer = doc.layers[0];
    const pointText = layer.textFrames.pointText;
    layer.textFrames.pointText = (p: number[]) => {
      const tf = pointText(p);
      mrapOnRead(tf.textRange.characterAttributes, 'size', 1);
      return tf;
    };
    const r = await runTool(registerCreateTextFrame, { x: 0, y: 0, contents: 'Hello' }, makeApp(doc));
    expect(r.success).toBe(true);
    expect(r.verified.fontSize).toBe(12);
  });

  it('インド系文字を含むときだけ、自動で optyca コンポーザーに切り替える（issue #72）', async () => {
    for (const contents of ['વિકાસ', 'हिन्दी', 'বাংলা', 'தமிழ்', 'Bal Melo – બાળ મેળો']) {
      const doc = makeDoc();
      const r = await runTool(registerCreateTextFrame, { x: 0, y: 0, contents }, makeApp(doc));
      expect(r.composer).toBe('optyca');
      expect(doc.layers[0].pageItems[0].textRange.paragraphAttributes.composerEngine).toBe('OPTYCA');
    }
    for (const contents of ['Hello', '日本語テキスト', 'café', '']) {
      const doc = makeDoc();
      const r = await runTool(registerCreateTextFrame, { x: 0, y: 0, contents }, makeApp(doc));
      expect(r.composer).toBeUndefined();
      expect(doc.layers[0].pageItems[0].textRange.paragraphAttributes.composerEngine).toBeUndefined();
    }
  });

  it('composer の指定は自動判定より優先する', async () => {
    const forced = makeDoc();
    await runTool(registerCreateTextFrame, { x: 0, y: 0, contents: 'Hello', composer: 'optyca' }, makeApp(forced));
    expect(forced.layers[0].pageItems[0].textRange.paragraphAttributes.composerEngine).toBe('OPTYCA');

    const kept = makeDoc();
    await runTool(registerCreateTextFrame, { x: 0, y: 0, contents: 'વિકાસ', composer: 'unchanged' }, makeApp(kept));
    expect(kept.layers[0].pageItems[0].textRange.paragraphAttributes.composerEngine).toBeUndefined();

    const latin = makeDoc();
    const r = await runTool(registerCreateTextFrame, { x: 0, y: 0, contents: 'વિકાસ', composer: 'latin_cjk' }, makeApp(latin));
    expect(r.composer).toBe('latin_cjk');
    expect(latin.layers[0].pageItems[0].textRange.paragraphAttributes.composerEngine).toBe('LATIN_CJK');
  });

  it('コンポーザーを設定できなくても、作成したテキストは残して warnings で伝える', async () => {
    const doc = makeDoc();
    const layer = doc.layers[0];
    const pointText = layer.textFrames.pointText;
    layer.textFrames.pointText = (p: number[]) => {
      const tf = pointText(p);
      Object.defineProperty(tf.textRange.paragraphAttributes, 'composerEngine', { set() { throw new Error('unsupported'); } });
      return tf;
    };
    const r = await runTool(registerCreateTextFrame, { x: 0, y: 0, contents: 'વિકાસ' }, makeApp(doc));
    expect(r.success).toBe(true);
    expect(r.uuid).toBeTruthy();
    expect(r.composer).toBeUndefined();
    expect(r.warnings[0]).toContain('unsupported');
    expect(layer.pageItems).toHaveLength(1);
  });

  it('schema: justification enum, positive leading, baseline wording', () => {
    const schema = captureInputSchema(registerCreateTextFrame);
    const base = { x: 0, y: 0, contents: 'x' };
    expect(schema.safeParse({ ...base, justification: 'justify_left', leading: 12 }).success).toBe(true);
    expect(schema.safeParse({ ...base, justification: 'middle' }).success).toBe(false);
    expect(schema.safeParse({ ...base, leading: 0 }).success).toBe(false);
    expect(schema.shape.y.description).toContain('BASELINE');
  });
});

describe('create_path_text (T11-5, C)', () => {
  it('returns an error before creating anything when the font is not found', async () => {
    const doc = makeDoc();
    const layer = doc.layers[0];
    const path = layer.addItem(makeItem('PathItem', { note: UUID_A }));
    const r = await runTool(registerCreatePathText, {
      path_uuid: UUID_A, contents: 'Hi', font_name: 'NoSuchFont',
    }, makeApp(doc));
    expect(r.error).toBe(true);
    expect(r.font_candidates).toEqual([]);
    expect(layer.pageItems).toEqual([path]);
  });

  it('インド系文字のパス上文字も optyca コンポーザーにする', async () => {
    const doc = makeDoc();
    doc.layers[0].addItem(makeItem('PathItem', { note: UUID_A }));
    const r = await runTool(registerCreatePathText, { path_uuid: UUID_A, contents: 'વિકાસ' }, makeApp(doc));
    expect(r.composer).toBe('optyca');
    expect(doc.layers[0].pageItems[1].textRange.paragraphAttributes.composerEngine).toBe('OPTYCA');
  });

  it('resolves the coordinate system and applies justification', async () => {
    const { params } = await captureCall(registerCreatePathText, { path_uuid: UUID_A, contents: 'Hi' });
    expect(params.coordinate_system).toBe('document');

    const doc = makeDoc();
    doc.layers[0].addItem(makeItem('PathItem', { note: UUID_A }));
    const r = await runTool(registerCreatePathText, {
      path_uuid: UUID_A, contents: 'Hi', justification: 'center',
    }, makeApp(doc));
    expect(r.success).toBe(true);
    const tf = doc.layers[0].pageItems[1];
    expect(tf.textRange.paragraphAttributes.justification).toBe('CENTER');
  });
});

// ─── create_gradient ───────────────────────────────────────────

describe('create_gradient (A)', () => {
  const stops = [
    { color: { type: 'rgb', r: 255, g: 0, b: 0 }, position: 0 },
    { color: { type: 'rgb', r: 0, g: 0, b: 255 }, position: 100 },
  ];

  it('reports verified bounds relative to the artboard and lists missing UUIDs', async () => {
    const doc = makeDoc({ artboardRect: [100, 1000, 600, 0] });
    doc.layers[0].addItem(makeItem('PathItem', { note: UUID_A, geometricBounds: [110, 990, 160, 940] }));
    const r = await runTool(registerCreateGradient, {
      name: 'g', stops, apply_to_uuids: [UUID_A, UUID_MISSING], coordinate_system: 'artboard-web',
    }, makeApp(doc));
    expect(r.coordinateSystem).toBe('artboard-web');
    expect(r.verified[0].bounds).toMatchObject({ x: 10, y: 10, width: 50, height: 50 });
    // 「付いていない＝アートボード相対」と読ませないよう、相対のときも明示する
    expect(r.verified[0].bounds.artboardRelative).toBe(true);
    expect(r.appliedCount).toBe(1);
    expect(r.notFound).toEqual([UUID_MISSING]);
    expect(r.success).toBe(false);
  });

  // 実機（2026）では add() がそれまで末尾の分岐点を 100% へ動かす。上書きしながら add() すると
  // 2 番目の分岐点が 100% に飛んでいた（#54）
  function quirkyGradientDoc(): { doc: Fake; created: Fake[] } {
    const doc = makeDoc();
    const created: Fake[] = [];
    doc.gradients = {
      add: () => {
        const stops: Fake[] = [{ rampPoint: 0 }, { rampPoint: 100 }];
        (stops as Fake).add = () => {
          stops[stops.length - 1].rampPoint = 100;
          const s = { rampPoint: 100 };
          stops.push(s);
          return s;
        };
        const g = { name: '', type: 'LINEAR', gradientStops: stops };
        created.push(g);
        return g;
      },
    };
    return { doc, created };
  }
  const stop = (position: number, r: number) => ({ color: { type: 'rgb', r, g: 0, b: 0 }, position });

  it('places every stop at its position with more than two stops (#54)', async () => {
    const { doc, created } = quirkyGradientDoc();
    await runTool(registerCreateGradient, {
      name: 'g', stops: [stop(0, 1), stop(22, 2), stop(72, 3), stop(100, 4)],
    }, makeApp(doc));
    const got = created[0].gradientStops.map((s: Fake) => [s.rampPoint, s.color.red]);
    expect(got).toEqual([[0, 1], [22, 2], [72, 3], [100, 4]]);
  });

  it('sorts stops given out of order by position (#54)', async () => {
    const { doc, created } = quirkyGradientDoc();
    await runTool(registerCreateGradient, {
      name: 'g', stops: [stop(0, 1), stop(100, 4), stop(22, 2), stop(72, 3)],
    }, makeApp(doc));
    expect(created[0].gradientStops.map((s: Fake) => s.rampPoint)).toEqual([0, 22, 72, 100]);
    expect(created[0].gradientStops.map((s: Fake) => s.color.red)).toEqual([1, 2, 3, 4]);
  });

  it('resolves the coordinate system when omitted', async () => {
    const { params } = await captureCall(registerCreateGradient, { name: 'g', stops });
    expect(params.coordinate_system).toBe('document');
  });
});

// ─── duplicate_objects ─────────────────────────────────────────

describe('duplicate_objects (T11-3, T11-9, E)', () => {
  function cloneTree(item: Fake): Fake {
    if (item.typename === 'GroupItem') {
      return makeGroup(item.pageItems.map(cloneTree), { note: item.note, tags: fakeTags(item.tags) });
    }
    return makeItem(item.typename, { note: item.note, tags: fakeTags(item.tags), geometricBounds: [...item.geometricBounds] });
  }

  function makeDuplicable(item: Fake, layer: Fake) {
    item.duplicate = () => layer.addItem(cloneTree(item));
    return item;
  }

  it('gives the copy and its tagged descendants new UUIDs, keeping memos', async () => {
    const doc = makeDoc();
    const layer = doc.layers[0];
    const child1 = makeItem('PathItem', { note: `${UUID_B} designer memo` });
    const child2 = makeItem('PathItem', { note: 'plain memo without uuid' });
    const group = makeDuplicable(makeGroup([child1, child2], { note: UUID_A }), layer);
    layer.addItem(group);

    const r = await runTool(registerDuplicateObjects, { uuids: [UUID_A] }, makeApp(doc));
    expect(r.success).toBe(true);
    const copy = layer.pageItems[1];
    expect(r.items[0].newUuid).not.toBe(UUID_A);
    expect(tagValue(copy)).toBe(r.items[0].newUuid);
    expect(tagValue(copy.pageItems[0])).toBeTruthy();
    expect(tagValue(copy.pageItems[0])).not.toBe(UUID_B);
    expect(copy.pageItems[0].note.endsWith(' designer memo')).toBe(true);
    expect(tagValue(copy.pageItems[1])).toBeUndefined();
    expect(copy.pageItems[1].note).toBe('plain memo without uuid');
    // 元は変わらない
    expect(group.note).toBe(UUID_A);
    expect(child1.note).toBe(`${UUID_B} designer memo`);
  });

  it('warns when a child of the copy could not get a new UUID (tag not writable)', async () => {
    const doc = makeDoc();
    const layer = doc.layers[0];
    const child = makeItem('PathItem', { name: 'locked-child', note: UUID_B });
    const group = makeGroup([child], { note: UUID_A });
    group.duplicate = () => {
      const copy = layer.addItem(cloneTree(group));
      rejectTagWrites(copy.pageItems[0]);
      copy.pageItems[0].name = 'locked-child';
      return copy;
    };
    layer.addItem(group);

    const r = await runTool(registerDuplicateObjects, { uuids: [UUID_A] }, makeApp(doc));
    expect(r.warnings.join(' ')).toMatch(new RegExp(`Copy of ${UUID_A}: 1 object\\(s\\) kept the source's UUID.*locked-child.*${UUID_B}`));
    expect(r.items[0].newUuid).not.toBe(UUID_A);
  });

  it('keeps successful copies and reports failures and missing UUIDs', async () => {
    const doc = makeDoc();
    const layer = doc.layers[0];
    layer.addItem(makeDuplicable(makeItem('PathItem', { note: UUID_A }), layer));
    const broken = makeItem('PathItem', { note: UUID_C });
    broken.duplicate = () => {
      throw new Error('boom');
    };
    layer.addItem(broken);

    const r = await runTool(registerDuplicateObjects, { uuids: [UUID_A, UUID_C, UUID_MISSING] }, makeApp(doc));
    expect(r.success).toBe(false);
    expect(r.duplicatedCount).toBe(1);
    expect(r.items[0].sourceUuid).toBe(UUID_A);
    expect(r.failed).toEqual([{ sourceUuid: UUID_C, message: 'boom' }]);
    expect(r.notFound).toEqual([UUID_MISSING]);
  });

  it('uses the topmost of same-named target layers and warns', async () => {
    const src = makeLayer('Src');
    const top = makeLayer('Dup');
    const lower = makeLayer('Dup');
    const doc = makeDoc({ layers: [src, top, lower] });
    const item = makeItem('PathItem', { note: UUID_A });
    item.duplicate = (target: Fake) => target.addItem(cloneTree(item));
    src.addItem(item);

    const r = await runTool(registerDuplicateObjects, { uuids: [UUID_A], target_layer: 'Dup' }, makeApp(doc));
    expect(r.success).toBe(true);
    expect(top.pageItems).toHaveLength(1);
    expect(lower.pageItems).toHaveLength(0);
    expect(r.warnings[0]).toContain("2 top-level layers are named 'Dup'");
  });

  it('resolves the coordinate system and offsets Y-up in document coordinates', async () => {
    const { params } = await captureCall(registerDuplicateObjects, { uuids: [UUID_A], offset: { x: 5, y: 7 } });
    expect(params.coordinate_system).toBe('document');

    const doc = makeDoc();
    const layer = doc.layers[0];
    layer.addItem(makeDuplicable(makeItem('PathItem', { note: UUID_A }), layer));
    await runTool(registerDuplicateObjects, { uuids: [UUID_A], offset: { x: 5, y: 7 } }, makeApp(doc));
    expect(layer.pageItems[1].translated).toEqual([[5, 7]]);
  });
});

// ─── place_symbol ─────────────────────────────────────────────

describe('place_symbol (T11-3)', () => {
  it('resolves the coordinate system instead of falling back to artboard-web', async () => {
    const { params } = await captureCall(registerPlaceSymbol, { action: 'place', symbol_name: 's', x: 1, y: 2 });
    expect(params.coordinate_system).toBe('document');
  });

  it('places at document coordinates without artboard offset', async () => {
    const doc = makeDoc({ artboardRect: [100, 1000, 600, 0] });
    doc.symbols.push({ name: 's' });
    const r = await runTool(registerPlaceSymbol, {
      action: 'place', symbol_name: 's', x: 1, y: 2, coordinate_system: 'document',
    }, makeApp(doc));
    expect(r.success).toBe(true);
    expect(doc.layers[0].pageItems[0].position).toEqual([1, 2]);
  });
});

// ─── place_image ──────────────────────────────────────────────

describe('place_image (T11-4, T11-10)', () => {
  it('reports artboard-relative bounds even when x/y are omitted', async () => {
    const doc = makeDoc({ artboardRect: [100, 1000, 600, 0] });
    const layer = doc.layers[0];
    layer.placedItems.add = () => layer.addItem(makeItem('PlacedItem', { geometricBounds: [150, 900, 250, 800] }));
    const r = await runTool(registerPlaceImage, {
      file_path: '/tmp/a.png', coordinate_system: 'artboard-web',
    }, makeApp(doc));
    expect(r.verified.bounds).toMatchObject({ x: 50, y: 100, width: 100, height: 100 });
    expect(r.verified.bounds.artboardRelative).toBe(true);
  });

  it('runs with the heavy timeout', async () => {
    const { heavy } = await captureCall(registerPlaceImage, { file_path: '/tmp/a.png' });
    expect(heavy).toBe(true);
  });
});

// ─── import_svg_as_editable ───────────────────────────────────

describe('import_svg_as_editable (T11-2, T11-10, D)', () => {
  function setupSvgImport(colorSpace: 'rgb' | 'cmyk') {
    const doc = makeDoc({ colorSpace, artboardRect: [0, 1000, 500, 0] });
    const layer = doc.layers[0];
    const rgb = (r: number) => ({ typename: 'RGBColor', red: r, green: 0, blue: 0 });
    const src = [
      makeItem('PathItem', { filled: true, fillColor: rgb(255), stroked: true, strokeColor: rgb(10), geometricBounds: [0, 100, 50, 50] }),
      makeItem('PathItem', { filled: true, fillColor: { typename: 'CMYKColor' }, geometricBounds: [60, 100, 100, 60] }),
    ];
    const app = makeApp(doc);
    app.open = () => makeSvgDoc(src);
    return { doc, layer, app };
  }

  /** SVG を開いた一時ドキュメント。duplicate は浅いコピー（子は同じ参照を持つ） */
  function makeSvgDoc(src: Fake[]): Fake {
    const srcLayer = makeLayer('Layer 1');
    for (const s of src) srcLayer.addItem(s);
    const srcDoc = makeDoc({ layers: [srcLayer] });
    srcDoc.close = () => {};
    // 実機ではどのアイテムも（子も）duplicate できる
    for (const s of srcDoc.pageItems as Fake[]) {
      s.duplicate = (target: Fake) => {
        const copy = makeItem(s.typename, {
          filled: s.filled, fillColor: s.fillColor, stroked: s.stroked, strokeColor: s.strokeColor,
          geometricBounds: [...s.geometricBounds],
        });
        if (s.pathItems) copy.pathItems = s.pathItems;
        if (s.typename === 'GroupItem') copy.pageItems = [...s.pageItems];
        return target.addItem(copy);
      };
    }
    return srcDoc;
  }

  it('duplicates only top-level items, not compound-path sub-paths or group children (#52)', async () => {
    const doc = makeDoc({ artboardRect: [0, 1000, 500, 0] });
    const rgb = { typename: 'RGBColor', red: 230, green: 57, blue: 70 };
    const outer = makeItem('PathItem', { filled: true, fillColor: rgb, geometricBounds: [10, 110, 110, 10] });
    const hole = makeItem('PathItem', { filled: true, fillColor: rgb, geometricBounds: [35, 85, 85, 35] });
    const compound = makeItem('CompoundPathItem', { pathItems: [outer, hole], geometricBounds: [10, 110, 110, 10] });
    outer.parent = compound;
    hole.parent = compound;
    const group = makeGroup([
      makeItem('PathItem', { geometricBounds: [200, 100, 220, 80] }),
      makeItem('PathItem', { geometricBounds: [230, 100, 250, 80] }),
    ]);
    const app = makeApp(doc);
    let srcDoc: Fake;
    app.open = () => (srcDoc = makeSvgDoc([compound, group]));

    const r = await runTool(registerImportSvg, { file_path: '/tmp/holes.svg', group: false }, app);

    // 前提: 一時ドキュメントの doc.pageItems は実機同様に子まで含む
    expect(srcDoc!.pageItems).toHaveLength(6);
    expect(r.success).toBe(true);
    expect(r.importedCount).toBe(2);
    expect(r.duplicationErrors).toBeFalsy();
    expect(doc.layers[0].pageItems.map((i: Fake) => i.typename)).toEqual(['CompoundPathItem', 'GroupItem']);
  });

  it('fits to the artboard in document coordinates too', async () => {
    const { layer, app } = setupSvgImport('rgb');
    const r = await runTool(registerImportSvg, {
      file_path: '/tmp/a.svg', fit_to_artboard: true, coordinate_system: 'document',
    }, app);
    expect(r.success).toBe(true);
    const root = layer.pageItems[0];
    expect(root.typename).toBe('GroupItem');
    expect(root.resized.length).toBe(1);
    expect(r.warnings).toBeUndefined();
  });

  it('warns with the RGB color count when importing into a CMYK document', async () => {
    const { app } = setupSvgImport('cmyk');
    const r = await runTool(registerImportSvg, { file_path: '/tmp/a.svg' }, app);
    expect(r.success).toBe(true);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain('2 RGB');
    expect(r.warnings[0]).toContain('replace_color');
  });

  it('copies only layer-level items, not compound-path sub-paths or group children separately (#52)', async () => {
    const doc = makeDoc();
    const layer = doc.layers[0];
    const srcLayer = { typename: 'Layer' };
    const mk = (typename: string, parent: Fake) => {
      const it = makeItem(typename, { parent, geometricBounds: [0, 100, 50, 50] });
      it.duplicate = (target: Fake) => target.addItem(makeItem(typename, { geometricBounds: [0, 100, 50, 50] }));
      return it;
    };
    const cp = mk('CompoundPathItem', srcLayer);
    const grp = mk('GroupItem', srcLayer);
    // Document.pageItems は再帰的に子を含む（実機 Windows / 2026 で報告）
    const srcPageItems = [cp, mk('PathItem', cp), mk('PathItem', cp), grp, mk('PathItem', grp)];
    const app = makeApp(doc);
    app.open = () => ({ pageItems: srcPageItems, close: () => {} });

    const r = await runTool(registerImportSvg, { file_path: '/tmp/holes.svg', group: false }, app);
    expect(r.success).toBe(true);
    expect(r.importedCount).toBe(2);
    expect(layer.pageItems.map((i: Fake) => i.typename)).toEqual(['CompoundPathItem', 'GroupItem']);
  });

  it('runs with the heavy timeout', async () => {
    const { heavy } = await captureCall(registerImportSvg, { file_path: '/tmp/a.svg' });
    expect(heavy).toBe(true);
  });
});

// ─── place_color_chips / place_style_guide ────────────────────

function textWithColor(color: Fake) {
  const tf = makeTextFrame();
  tf.textRange.characterAttributes.fillColor = color;
  return tf;
}

describe('place_color_chips (T11-8)', () => {
  it('collects text colors, gradient stops and spot tints, skipping patterns and the chip layer', async () => {
    const art = makeLayer('Art');
    const chips = makeLayer('Color Chips');
    const doc = makeDoc({ layers: [art, chips] });
    const spot = { name: 'PANTONE 185 C', color: { typename: 'CMYKColor', cyan: 0, magenta: 90, yellow: 80, black: 0 } };
    const cmyk = (k: number) => ({ typename: 'CMYKColor', cyan: 0, magenta: 0, yellow: 0, black: k });
    art.addItem(makeItem('PathItem', { filled: true, fillColor: { typename: 'SpotColor', spot, tint: 100 } }));
    art.addItem(makeItem('PathItem', { filled: true, fillColor: { typename: 'SpotColor', spot, tint: 50 } }));
    art.addItem(makeItem('PathItem', {
      filled: true,
      fillColor: {
        typename: 'GradientColor',
        gradient: { name: 'g', type: 'LINEAR', gradientStops: [{ color: cmyk(20) }, { color: cmyk(40) }] },
      },
    }));
    art.addItem(makeItem('PathItem', { filled: true, fillColor: { typename: 'PatternColor', pattern: { name: 'p' } } }));
    art.addItem(textWithColor(cmyk(100)));
    // 前回実行時のチップ（除外される）
    chips.addItem(makeItem('PathItem', { filled: true, fillColor: cmyk(55) }));

    const r = await runTool(registerPlaceColorChips, { include_info: true }, makeApp(doc));
    expect(r.success).toBe(true);
    // spot 100% / spot 50% / K20 / K40 / K100
    expect(r.chipCount).toBe(5);
    expect(r.skippedColors).toEqual({ PatternColor: 1 });
    const labels = chips.pageItems.filter((i: Fake) => i.typename === 'TextFrame').map((t: Fake) => t.contents);
    expect(labels).toContain('PANTONE 185 C');
    expect(labels).toContain('PANTONE 185 C 50%');
    expect(labels).not.toContain('C0 M0 Y0 K55');
  });

  it('文字色を読めなかったテキストは textReadFailures に出す（チップは作り終えているので success は変えない）', async () => {
    const art = makeLayer('Art');
    const doc = makeDoc({ layers: [art] });
    const cmyk = (k: number) => ({ typename: 'CMYKColor', cyan: 0, magenta: 0, yellow: 0, black: k });
    art.addItem(makeItem('PathItem', { filled: true, fillColor: cmyk(30) }));
    const broken = textWithColor(cmyk(100));
    mrapOnRead(broken.textRange.characters[0], 'characterAttributes');
    art.addItem(broken);
    const r = await runTool(registerPlaceColorChips, {}, makeApp(doc));
    expect(r.success).toBe(true);
    expect(r.chipCount).toBe(1);
    expect(r.textReadFailures.count).toBe(1);
  });
});

describe('place_style_guide (T11-1)', () => {
  function docWithRepeatedGaps() {
    const art = makeLayer('Art');
    const doc = makeDoc({ layers: [art], artboardRect: [0, 1000, 500, 0] });
    // 横に 10pt 間隔で 3 つ並べる（同じ間隔が 2 回 → 注釈対象）
    for (const left of [100, 120, 140]) {
      art.addItem(makeItem('PathItem', {
        filled: true,
        fillColor: { typename: 'CMYKColor', cyan: 0, magenta: 0, yellow: 0, black: 100 },
        geometricBounds: [left, 500, left + 10, 490],
      }));
    }
    doc.layers.add = () => {
      const l = makeLayer('');
      l.parent = doc;
      doc.layers.push(l);
      return l;
    };
    return doc;
  }

  function annotationBars(layer: Fake): Fake[] {
    const out: Fake[] = [];
    const walk = (c: Fake) => {
      for (const i of c.pageItems) {
        if (i.typename === 'GroupItem') walk(i);
        else if (i.typename === 'PathItem' && i.opacity < 100) out.push(i);
      }
    };
    walk(layer);
    return out;
  }

  it('creates a non-printing layer and draws nothing on the artboard by default', async () => {
    const doc = docWithRepeatedGaps();
    const r = await runTool(registerPlaceStyleGuide, {}, makeApp(doc));
    expect(r.success).toBe(true);
    const guide = doc.layers.find((l: Fake) => l.name === 'Style Guide');
    expect(guide.printable).toBe(false);
    expect(r.nonPrintingLayer).toBe(true);
    expect(r.artboardAnnotations).toBe(false);
    expect(r.sections.horizontalSpacings).toBe(1);
    expect(annotationBars(guide)).toHaveLength(0);
    expect(r.warnings).toBeUndefined();
  });

  it('draws on-artboard bars only when annotate_artboard is true', async () => {
    const doc = docWithRepeatedGaps();
    await runTool(registerPlaceStyleGuide, { annotate_artboard: true }, makeApp(doc));
    const guide = doc.layers.find((l: Fake) => l.name === 'Style Guide');
    expect(annotationBars(guide).length).toBeGreaterThan(0);
  });

  /** 実機ではグループの子も .layer を持つ（フェイクの addItem は直下にしか付けない） */
  function setLayerDeep(item: Fake, layer: Fake) {
    item.layer = layer;
    for (const c of item.pageItems ?? []) setLayerDeep(c, layer);
    for (const c of item.pathItems ?? []) setLayerDeep(c, layer);
  }

  it('measures spacing among siblings only: between cards, and inside each card, never card-to-child (#52)', async () => {
    const art = makeLayer('Art');
    const doc = makeDoc({ layers: [art], artboardRect: [0, 1000, 500, 0] });
    // 幅 20 のカード（グループ）を 20pt 間隔で 3 つ。カード内部は 8pt 幅の子 2 つが 4pt 間隔
    for (const left of [100, 140, 180]) {
      const card = makeGroup([
        makeItem('PathItem', { geometricBounds: [left, 500, left + 8, 490] }),
        makeItem('PathItem', { geometricBounds: [left + 12, 500, left + 20, 490] }),
      ]);
      art.addItem(card);
      setLayerDeep(card, art);
    }
    expect(doc.pageItems).toHaveLength(9);
    const r = await runTool(registerPlaceStyleGuide, {}, makeApp(doc));
    expect(r.success).toBe(true);
    // カード間の 20pt とカード内の 4pt の 2 種類（別カードの子どうしの 24pt・36pt や、カードと子の比較は数えない）
    expect(r.sections.horizontalSpacings).toBe(2);
  });

  it('still finds spacing when everything sits inside a single group on the layer (#52)', async () => {
    const art = makeLayer('Art');
    const doc = makeDoc({ layers: [art], artboardRect: [0, 1000, 500, 0] });
    const wrapper = makeGroup([100, 120, 140].map((left) => makeItem('PathItem', { geometricBounds: [left, 500, left + 10, 490] })));
    art.addItem(wrapper);
    setLayerDeep(wrapper, art);
    const r = await runTool(registerPlaceStyleGuide, {}, makeApp(doc));
    expect(r.success).toBe(true);
    expect(r.sections.horizontalSpacings).toBe(1);
  });

  it('does not let group descendants crowd top-level items out of the 150-item scan (#52)', async () => {
    const art = makeLayer('Art');
    const doc = makeDoc({ layers: [art], artboardRect: [0, 1000, 500, 0] });
    // 先頭に子を 200 個持つグループ（他のどれとも軸が重ならない位置）
    const children = Array.from({ length: 200 }, () => makeItem('PathItem', { geometricBounds: [0, 900, 10, 890] }));
    const big = makeGroup(children);
    art.addItem(big);
    setLayerDeep(big, art);
    for (const left of [100, 120, 140]) {
      art.addItem(makeItem('PathItem', { geometricBounds: [left, 500, left + 10, 490] }));
    }
    const r = await runTool(registerPlaceStyleGuide, {}, makeApp(doc));
    expect(r.success).toBe(true);
    expect(r.sections.horizontalSpacings).toBe(1);
  });

  it('keeps an existing printable layer as is and warns', async () => {
    const doc = docWithRepeatedGaps();
    const existing = makeLayer('Style Guide');
    existing.parent = doc;
    doc.layers.push(existing);
    const r = await runTool(registerPlaceStyleGuide, {}, makeApp(doc));
    expect(existing.printable).toBe(true);
    expect(r.nonPrintingLayer).toBe(false);
    expect(r.warnings[0]).toContain('printable');
  });
});
