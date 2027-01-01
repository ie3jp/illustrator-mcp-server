import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { fakeTags, ignoreWrites, makeItem, rejectTagWrites, rejectWrites, tagValue } from './helpers/fake-illustrator.js';

// common.jsx（ES3）を Node で評価してテストする（動的評価はテスト専用）
const jsxPath = path.resolve(__dirname, '../../src/jsx/helpers/common.jsx');
const jsxCode = fs.readFileSync(jsxPath, 'utf-8');

function loadHelpers(appVersion = '28.0') {
  // ExtendScript のグローバルオブジェクトをモック
  const wrappedCode = `
  var TextType = { POINTTEXT: 1, AREATEXT: 2, PATHTEXT: 3 };
  var app = { version: ${JSON.stringify(appVersion)} };
  var writtenFiles = {};

  function File(filePath) {
    this.encoding = '';
    this.open = function() { return true; };
    this.write = function(content) { writtenFiles[filePath] = content; };
    this.close = function() {};
  }

  ${jsxCode}

  return {
    resolveTargetLayer: resolveTargetLayer,
    webToAiPoint: webToAiPoint,
    getParentLayerName: getParentLayerName,
    getTextKind: getTextKind,
    iterateAllItems: iterateAllItems,
    checkIllustratorVersion: checkIllustratorVersion,
    writeResultFile: writeResultFile,
    readWrittenResult: function(filePath) {
      return jsonParse(writtenFiles[filePath]);
    },
    // app.activeDocument を介さず偽のコンテナから UUID インデックスを組む
    buildUUIDIndexFor: function (container) {
      _resetUUIDIndex();
      _indexContainer(container);
      return _uuidIndex;
    },
    setActiveDocument: function (doc) {
      app.activeDocument = doc;
      _uuidIndex = null;
    },
    ensureUUID: ensureUUID,
    reassignUUID: reassignUUID,
    reassignUUIDDeep: reassignUUIDDeep,
    uuidReassignWarning: uuidReassignWarning,
    summarizeColors: summarizeColors,
    pixelSizeFromMatrix: pixelSizeFromMatrix,
    resolveTopLevelLayer: resolveTopLevelLayer,
    getItemUUID: getItemUUID,
    getItemMeta: getItemMeta,
    setItemMeta: setItemMeta,
    embedPlacedItem: embedPlacedItem,
    getZIndex: getZIndex,
    findItemByUUID: findItemByUUID,
    getUUIDDuplicates: getUUIDDuplicates,
    colorToObject: colorToObject,
    getBounds: getBounds,
    checkArtboardBounds: checkArtboardBounds,
    verifyItem: verifyItem,
  };
`;

  // eslint-disable-next-line no-new-func -- test-only: evaluating ES3 ExtendScript helpers in Node.js (same pattern as json-stringify.test.ts)
  const factory = new Function(wrappedCode); // NOSONAR
  return factory() as {
    resolveTargetLayer: (doc: unknown, layerName: string | null) => unknown;
    webToAiPoint: (x: number, y: number, coordSystem: string, artboardRect: number[] | null) => number[];
    getParentLayerName: (item: unknown) => string;
    getTextKind: (tf: unknown) => string;
    iterateAllItems: (container: unknown, callback: (item: unknown) => void) => void;
    checkIllustratorVersion: () => { error: boolean; message: string } | null;
    writeResultFile: (filePath: string, result: unknown) => void;
    readWrittenResult: (filePath: string) => unknown;
    buildUUIDIndexFor: (container: unknown) => Record<string, { name: string }>;
  } & ExtraHelpers;
}

type ExtraHelpers = {
  setActiveDocument: (doc: unknown) => void;
  ensureUUID: (item: unknown) => string;
  reassignUUID: (item: unknown) => string | null;
  reassignUUIDDeep: (item: unknown) => Array<{ uuid: string; type: string; name: string }>;
  uuidReassignWarning: (failures: Array<{ uuid: string; type: string; name: string }>, label: string) => string | null;
  summarizeColors: (colors: Array<Record<string, unknown>>) => Array<Record<string, unknown>>;
  pixelSizeFromMatrix: (m: Record<string, number>, w: number, h: number) => { width: number; height: number } | null;
  resolveTopLevelLayer: (doc: unknown, name: string, warnings?: string[]) => { layer: unknown; index: number } | null;
  getItemUUID: (item: unknown) => string;
  getItemMeta: (item: unknown, key: string) => string | null;
  setItemMeta: (item: unknown, key: string, value: string) => boolean;
  embedPlacedItem: (doc: unknown, placed: unknown, finalName?: string) => any;
  getZIndex: (item: unknown) => number;
  findItemByUUID: (uuid: string) => { name: string } | null;
  getUUIDDuplicates: () => Array<{ uuid: string; count: number }>;
  colorToObject: (color: unknown) => Record<string, unknown>;
  getBounds: (item: unknown, coordSystem: string, artboardRect: number[] | null) => Record<string, unknown>;
  checkArtboardBounds: (item: unknown, artboardRect: number[] | null) => string | null;
  verifyItem: (item: unknown, coordSystem?: string, artboardRect?: number[] | null) => Record<string, unknown>;
};

const helpers = loadHelpers() as {
  resolveTargetLayer: (doc: unknown, layerName: string | null) => unknown;
  webToAiPoint: (x: number, y: number, coordSystem: string, artboardRect: number[] | null) => number[];
  getParentLayerName: (item: unknown) => string;
  getTextKind: (tf: unknown) => string;
  iterateAllItems: (container: unknown, callback: (item: unknown) => void) => void;
  buildUUIDIndexFor: (container: unknown) => Record<string, { name: string }>;
};

describe('webToAiPoint', () => {
  it('returns original coords for document coordinate system', () => {
    const result = helpers.webToAiPoint(100, 200, 'document', null);
    expect(result).toEqual([100, 200]);
  });

  it('converts artboard-web coords with artboard rect', () => {
    const abRect = [50, 800, 650, 0]; // [left, top, right, bottom]
    const result = helpers.webToAiPoint(10, 20, 'artboard-web', abRect);
    expect(result).toEqual([60, 780]); // [50+10, 800+(-20)]
  });

  it('returns original coords when artboard-web but no rect', () => {
    const result = helpers.webToAiPoint(100, 200, 'artboard-web', null);
    expect(result).toEqual([100, 200]);
  });
});

describe('checkIllustratorVersion', () => {
  it.each(['28.0', '29.1'])('v28 以上 (%s) は警告しない', (version) => {
    const versionHelpers = loadHelpers(version);

    expect(versionHelpers.checkIllustratorVersion()).toBeNull();
    versionHelpers.writeResultFile('/result.json', { success: true });
    expect(versionHelpers.readWrittenResult('/result.json')).toEqual({ success: true });
  });

  it.each(['24.0', '25.4', '26.0', '27.9'])('v24〜v27 (%s) は警告を1件付与する', (version) => {
    const versionHelpers = loadHelpers(version);

    expect(versionHelpers.checkIllustratorVersion()).toBeNull();
    versionHelpers.writeResultFile('/result.json', { success: true });
    const result = versionHelpers.readWrittenResult('/result.json') as { warnings: string[] };
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('below the verified baseline');
  });

  it('v24 未満はエラーを返す', () => {
    const versionHelpers = loadHelpers('23.9');

    const result = versionHelpers.checkIllustratorVersion();
    expect(result).toMatchObject({ error: true });
    expect(result?.message).toContain('v24');
  });

  it('数値として解釈できないバージョンはエラーを返す', () => {
    const versionHelpers = loadHelpers('unknown');

    expect(versionHelpers.checkIllustratorVersion()).toMatchObject({ error: true });
  });
});

describe('writeResultFile version warning', () => {
  it('既存 warnings に追記し、上書きしない', () => {
    const versionHelpers = loadHelpers('27.0');
    versionHelpers.checkIllustratorVersion();

    versionHelpers.writeResultFile('/result.json', { warnings: ['existing warning'] });

    const result = versionHelpers.readWrittenResult('/result.json') as { warnings: string[] };
    expect(result.warnings).toHaveLength(2);
    expect(result.warnings[0]).toBe('existing warning');
    expect(result.warnings[1]).toContain('below the verified baseline');
  });

  it('配列の結果には警告を付与しない', () => {
    const versionHelpers = loadHelpers('27.0');
    versionHelpers.checkIllustratorVersion();

    versionHelpers.writeResultFile('/result.json', [{ success: true }]);

    expect(versionHelpers.readWrittenResult('/result.json')).toEqual([{ success: true }]);
  });

  it('error: true の結果にも警告を付与する', () => {
    const versionHelpers = loadHelpers('27.0');
    versionHelpers.checkIllustratorVersion();

    versionHelpers.writeResultFile('/result.json', { error: true, message: 'failed' });

    const result = versionHelpers.readWrittenResult('/result.json') as {
      error: boolean;
      warnings: string[];
    };
    expect(result.error).toBe(true);
    expect(result.warnings).toHaveLength(1);
  });
});

describe('getParentLayerName', () => {
  it('returns layer name when parent is a Layer', () => {
    const item = { parent: { typename: 'Layer', name: 'Background' } };
    expect(helpers.getParentLayerName(item)).toBe('Background');
  });

  it('walks up to find Layer through groups', () => {
    const item = {
      parent: {
        typename: 'GroupItem',
        parent: { typename: 'Layer', name: 'Icons' },
      },
    };
    expect(helpers.getParentLayerName(item)).toBe('Icons');
  });

  it('returns empty string when no Layer found', () => {
    const item = { parent: null };
    expect(helpers.getParentLayerName(item)).toBe('');
  });
});

describe('getTextKind', () => {
  it('returns "point" for POINTTEXT', () => {
    expect(helpers.getTextKind({ kind: 1 })).toBe('point');
  });

  it('returns "area" for AREATEXT', () => {
    expect(helpers.getTextKind({ kind: 2 })).toBe('area');
  });

  it('returns "path" for PATHTEXT', () => {
    expect(helpers.getTextKind({ kind: 3 })).toBe('path');
  });

  it('returns "unknown" for unrecognized kind', () => {
    expect(helpers.getTextKind({ kind: 99 })).toBe('unknown');
  });

  it('returns "unknown" when kind throws', () => {
    const tf = {
      get kind() {
        throw new Error('no kind');
      },
    };
    expect(helpers.getTextKind(tf)).toBe('unknown');
  });
});

describe('resolveTargetLayer', () => {
  it('returns activeLayer when layerName is falsy', () => {
    const doc = { activeLayer: { name: 'Layer 1' } };
    expect(helpers.resolveTargetLayer(doc, null)).toBe(doc.activeLayer);
  });

  it('returns existing layer by name', () => {
    const existingLayer = { name: 'Icons' };
    const doc = {
      activeLayer: { name: 'Layer 1' },
      layers: {
        getByName: (name: string) => {
          if (name === 'Icons') return existingLayer;
          throw new Error('not found');
        },
      },
    };
    expect(helpers.resolveTargetLayer(doc, 'Icons')).toBe(existingLayer);
  });

  it('creates new layer when name not found', () => {
    const newLayer = { name: '' };
    const doc = {
      activeLayer: { name: 'Layer 1' },
      layers: {
        getByName: () => {
          throw new Error('not found');
        },
        add: () => newLayer,
      },
    };
    const result = helpers.resolveTargetLayer(doc, 'NewLayer') as { name: string };
    expect(result).toBe(newLayer);
    expect(result.name).toBe('NewLayer');
  });
});

describe('iterateAllItems', () => {
  it('iterates flat items', () => {
    const items: string[] = [];
    const container = {
      pageItems: {
        length: 3,
        0: { typename: 'PathItem', name: 'a' },
        1: { typename: 'PathItem', name: 'b' },
        2: { typename: 'PathItem', name: 'c' },
      },
    };
    helpers.iterateAllItems(container, (item: unknown) => {
      items.push((item as { name: string }).name);
    });
    expect(items).toEqual(['a', 'b', 'c']);
  });

  it('recurses into GroupItems', () => {
    const items: string[] = [];
    const container = {
      pageItems: {
        length: 2,
        0: { typename: 'PathItem', name: 'top' },
        1: {
          typename: 'GroupItem',
          name: 'group',
          pageItems: {
            length: 1,
            0: { typename: 'PathItem', name: 'nested' },
          },
        },
      },
    };
    helpers.iterateAllItems(container, (item: unknown) => {
      items.push((item as { name: string }).name);
    });
    expect(items).toEqual(['top', 'group', 'nested']);
  });
});

describe('UUID index (findItemByUUID support)', () => {
  // container.pageItems はサブレイヤー内を含まないため、layers も辿る必要がある
  it('finds an item nested one level inside a sublayer', () => {
    const topLayer = {
      pageItems: { length: 0 },
      layers: {
        length: 1,
        0: {
          pageItems: {
            length: 1,
            0: { typename: 'TextFrame', name: 'nested-in-sublayer', note: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' },
          },
          layers: { length: 0 },
        },
      },
    };
    const index = helpers.buildUUIDIndexFor(topLayer);
    const uuid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    expect(index[uuid]).toBeDefined();
    expect(index[uuid].name).toBe('nested-in-sublayer');
  });

  it('finds an item nested two levels inside stacked sublayers', () => {
    const topLayer = {
      pageItems: { length: 0 },
      layers: {
        length: 1,
        0: {
          pageItems: { length: 0 },
          layers: {
            length: 1,
            0: {
              pageItems: {
                length: 1,
                0: { typename: 'PlacedItem', name: 'deeply-nested', note: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff' },
              },
              layers: { length: 0 },
            },
          },
        },
      },
    };
    const index = helpers.buildUUIDIndexFor(topLayer);
    const uuid = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff';
    expect(index[uuid]).toBeDefined();
    expect(index[uuid].name).toBe('deeply-nested');
  });

  it('still finds flat items directly in the layer (no regression)', () => {
    const topLayer = {
      pageItems: {
        length: 1,
        0: { typename: 'TextFrame', name: 'flat', note: 'cccccccc-dddd-4eee-8fff-000000000000' },
      },
      layers: { length: 0 },
    };
    const index = helpers.buildUUIDIndexFor(topLayer);
    const uuid = 'cccccccc-dddd-4eee-8fff-000000000000';
    expect(index[uuid]).toBeDefined();
    expect(index[uuid].name).toBe('flat');
  });
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('ensureUUID（ID はタグに持ち、note には書かない）', () => {
  const LEGACY = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const PLUGIN_XML = '<LaTeX2AI_item latex2ai_version="1.1.0">\n    <latex cursor_position="10">$x::y$</latex>\n</LaTeX2AI_item>';

  it.each(['', 'designer note: 2025 spring campaign', PLUGIN_XML, '{"plugin":"data"}'])('note を変えずにタグへ保存する: %j', (note) => {
    const h = loadHelpers();
    const item = makeItem('PlacedItem', { note });
    const uuid = h.ensureUUID(item);
    expect(uuid).toMatch(UUID_RE);
    expect(tagValue(item)).toBe(uuid);
    expect(item.note).toBe(note);
    expect(h.ensureUUID(item)).toBe(uuid);
    expect(item.tags).toHaveLength(1);
    expect(h.buildUUIDIndexFor({ pageItems: [item] })[uuid]).toBe(item);
  });

  it('最初から別のタグがあるアイテム（リンク配置など）でも自分のタグだけを使う', () => {
    const h = loadHelpers();
    const item = makeItem('PlacedItem', { tags: fakeTags([{ name: 'other', value: 'v' }]) });
    const uuid = h.ensureUUID(item);
    expect(tagValue(item, 'other')).toBe('v');
    expect(h.getItemUUID(item)).toBe(uuid);
  });

  it.each([`${LEGACY}`, `${LEGACY}::rot=90`, `${LEGACY} memo`, `${LEGACY} memo::ai-mcp:rot=45`])('1.14.0 以前の ID はそのまま使い、note もタグも変えない: %j', (note) => {
    const h = loadHelpers();
    const item = makeItem('PathItem', { note });
    expect(h.ensureUUID(item)).toBe(LEGACY);
    expect(item.note).toBe(note);
    expect(item.tags).toHaveLength(0);
  });

  it('1.14.0 以前が壊した XML の note を元に戻し、ID と回転角度はタグへ移す', () => {
    const h = loadHelpers();
    const item = makeItem('PlacedItem', { note: `${LEGACY} ${PLUGIN_XML}::ai-mcp:rot=-12.5` });
    expect(h.ensureUUID(item)).toBe(LEGACY);
    expect(item.note).toBe(PLUGIN_XML);
    expect(h.getItemUUID(item)).toBe(LEGACY);
    expect(h.getItemMeta(item, 'rot')).toBe('-12.5');
  });

  it('壊れた note は、読み取りを挟まず ID で直接操作したときも元に戻す', () => {
    const h = loadHelpers();
    const item = makeItem('PlacedItem', { note: `${LEGACY} ${PLUGIN_XML}` });
    h.setActiveDocument({ layers: [{ pageItems: [item], layers: [] }] });
    expect(h.findItemByUUID(LEGACY)).toBe(item);
    expect(item.note).toBe(PLUGIN_XML);
  });

  it('ID をタグへ移せなければ、壊れた note にも触らない（ID を失わない）', () => {
    const h = loadHelpers();
    const note = `${LEGACY} ${PLUGIN_XML}`;
    const item = rejectTagWrites(makeItem('PlacedItem', { note }));
    expect(h.ensureUUID(item)).toBe(LEGACY);
    expect(item.note).toBe(note);
  });

  it('タグを書けなくても UUID を返し、保存できなかったことを結果の警告で報告する', () => {
    const h = loadHelpers();
    const item = rejectTagWrites(makeItem('PathItem', { name: 'locked-rect' }));
    expect(h.ensureUUID(item)).toMatch(UUID_RE);
    expect(item.note).toBe('');
    h.writeResultFile('/r.json', { success: true });
    const r = h.readWrittenResult('/r.json') as { warnings?: string[] };
    expect(r.warnings?.join(' ')).toMatch(/could not store its UUID.*locked-rect/);
  });

  it('タグの値の代入が例外になったら、作りかけのタグを残さない', () => {
    const h = loadHelpers();
    const item = makeItem('PathItem');
    const add = item.tags.add;
    item.tags.add = () => rejectWrites(add(), 'value');
    h.ensureUUID(item);
    expect(item.tags).toHaveLength(0);
  });

  it('代入が黙って無視された場合も読み返して報告する', () => {
    const h = loadHelpers();
    const item = makeItem('PathItem');
    const add = item.tags.add;
    item.tags.add = () => ignoreWrites(add(), 'value');
    h.ensureUUID(item);
    h.writeResultFile('/r.json', {});
    expect((h.readWrittenResult('/r.json') as { warnings?: string[] }).warnings).toHaveLength(1);
  });
});

describe('reassignUUID', () => {
  const OLD = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

  it('タグの ID を差し替える', () => {
    const h = loadHelpers();
    const item = makeItem('PathItem', { tags: fakeTags([{ name: 'aiMcpId', value: OLD }]) });
    const uuid = h.reassignUUID(item);
    expect(uuid).not.toBe(OLD);
    expect(h.getItemUUID(item)).toBe(uuid);
    expect(item.tags).toHaveLength(1);
  });

  it('note に古い ID があってもタグの新しい ID が優先され、メモは変わらない', () => {
    const h = loadHelpers();
    const item = makeItem('PathItem', { note: `${OLD} memo::ai-mcp:rot=45` });
    const uuid = h.reassignUUID(item);
    expect(h.getItemUUID(item)).toBe(uuid);
    expect(item.note).toBe(`${OLD} memo::ai-mcp:rot=45`);
    expect(h.getItemMeta(item, 'rot')).toBe('45');
  });

  it('書き込めなかったら null を返す（保存されていない UUID を返さない）', () => {
    const h = loadHelpers();
    expect(h.reassignUUID(rejectTagWrites(makeItem('PathItem', { note: OLD })))).toBeNull();
  });
});

describe('reassignUUIDDeep', () => {
  const U1 = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const U2 = 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const U3 = 'cccccccc-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const idTag = (value: string) => fakeTags([{ name: 'aiMcpId', value }]);

  it('グループ本体・入れ子の子・複合パス内部の UUID を振り直し、UUID のないものには付けない', () => {
    const h = loadHelpers();
    const inner = makeItem('PathItem', { note: `${U3} memo` });
    const compound = makeItem('CompoundPathItem', { pageItems: [], pathItems: [inner] });
    const untagged = makeItem('PathItem', { note: 'plain memo' });
    const sub = makeItem('GroupItem', { tags: idTag(U2), pageItems: [compound, untagged] });
    const group = makeItem('GroupItem', { tags: idTag(U1), pageItems: [sub] });
    expect(h.reassignUUIDDeep(group)).toEqual([]);
    for (const [item, old] of [[group, U1], [sub, U2], [inner, U3]]) {
      expect(h.getItemUUID(item)).toMatch(UUID_RE);
      expect(h.getItemUUID(item)).not.toBe(old);
    }
    expect(h.getItemUUID(compound)).toBe('');
    expect(h.getItemUUID(untagged)).toBe('');
    expect(untagged.note).toBe('plain memo');
  });

  it('振り直せなかった子を旧 UUID 付きで返す', () => {
    const h = loadHelpers();
    const lockedChild = rejectTagWrites(makeItem('PathItem', { name: 'locked', tags: idTag(U2) }));
    const legacyChild = rejectTagWrites(makeItem('TextFrame', { name: 'stuck', note: U3 }));
    const group = makeItem('GroupItem', { name: 'g', tags: idTag(U1), pageItems: [lockedChild, legacyChild] });
    const failures = h.reassignUUIDDeep(group);
    expect(h.getItemUUID(group)).not.toBe(U1);
    expect(failures).toEqual([
      { uuid: U2, type: 'path', name: 'locked' },
      { uuid: U3, type: 'text', name: 'stuck' },
    ]);
    expect(h.uuidReassignWarning(failures, 'Copy of x')).toMatch(/Copy of x: 2 object\(s\).*kept the source's UUID/);
    expect(h.uuidReassignWarning([], 'Copy of x')).toBeNull();
  });
});

describe('embedPlacedItem', () => {
  it.each([['RasterItem', 'rasterItems'], ['GroupItem', 'groupItems']])('変換後の %s を見つけ、名前を戻す', (typename, key) => {
    const h = loadHelpers();
    const doc: any = { rasterItems: [], groupItems: [], pageItems: [] };
    const placed: any = { name: 'logo', embed() { doc[key].push({ typename, name: this.name }); } };
    const r = h.embedPlacedItem(doc, placed, 'logo');
    expect(r).toEqual({ typename, name: 'logo' });
  });
});

describe('summarizeColors', () => {
  it('同一色をまとめて count を付け、多い順に並べる', () => {
    const h = loadHelpers();
    const k = () => ({ type: 'cmyk', c: 0, m: 0, y: 0, k: 100 });
    const red = () => ({ type: 'rgb', r: 255, g: 0, b: 0 });
    const list = h.summarizeColors([red(), k(), k(), red(), k()]);
    expect(list).toEqual([
      { type: 'cmyk', c: 0, m: 0, y: 0, k: 100, count: 3 },
      { type: 'rgb', r: 255, g: 0, b: 0, count: 2 },
    ]);
  });
});

describe('pixelSizeFromMatrix', () => {
  it('回転した画像の外接矩形から元のピクセル数を復元する', () => {
    const h = loadHelpers();
    const s = 0.5;
    const t = (20 * Math.PI) / 180;
    const [W, H] = [800, 600];
    const m = { mValueA: s * Math.cos(t), mValueB: s * Math.sin(t), mValueC: -s * Math.sin(t), mValueD: s * Math.cos(t) };
    const aabbW = W * s * Math.cos(t) + H * s * Math.sin(t);
    const aabbH = W * s * Math.sin(t) + H * s * Math.cos(t);
    expect(h.pixelSizeFromMatrix(m, aabbW, aabbH)).toEqual({ width: 800, height: 600 });
  });

  it('45° では解けないので null', () => {
    const h = loadHelpers();
    const v = Math.SQRT1_2;
    expect(h.pixelSizeFromMatrix({ mValueA: v, mValueB: v, mValueC: -v, mValueD: v }, 100, 100)).toBeNull();
  });
});

describe('resolveTopLevelLayer', () => {
  it('同名が複数あれば最上位を返して警告を積む', () => {
    const h = loadHelpers();
    const layers = [{ name: 'A' }, { name: 'X' }, { name: 'X' }];
    const warnings: string[] = [];
    const r = h.resolveTopLevelLayer({ layers }, 'X', warnings);
    expect(r).toEqual({ layer: layers[1], index: 1 });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("2 top-level layers are named 'X'");
  });

  it('一意なら警告なし、なければ null', () => {
    const h = loadHelpers();
    const layers = [{ name: 'A' }];
    const warnings: string[] = [];
    expect(h.resolveTopLevelLayer({ layers }, 'A', warnings)).toEqual({ layer: layers[0], index: 0 });
    expect(h.resolveTopLevelLayer({ layers }, 'B', warnings)).toBeNull();
    expect(warnings).toEqual([]);
  });
});

describe('メタデータ（回転角度）', () => {
  const U = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

  it('タグに書き、書き直せる。note は変えない', () => {
    const h = loadHelpers();
    const item = makeItem('PathItem', { note: 'memo' });
    expect(h.getItemMeta(item, 'rot')).toBeNull();
    expect(h.setItemMeta(item, 'rot', '30')).toBe(true);
    expect(h.setItemMeta(item, 'rot', '60')).toBe(true);
    expect(h.getItemMeta(item, 'rot')).toBe('60');
    expect(item.tags).toHaveLength(1);
    expect(item.note).toBe('memo');
  });

  it.each([`${U}::ai-mcp:rot=90`, `${U} memo::ai-mcp:rot=90`, `${U}::rot=90::foo=bar`])('1.14.0 以前の note の値を読み、以後はタグを優先する: %j', (note) => {
    const h = loadHelpers();
    const item = makeItem('PathItem', { note });
    expect(h.getItemMeta(item, 'rot')).toBe('90');
    h.setItemMeta(item, 'rot', '120');
    expect(h.getItemMeta(item, 'rot')).toBe('120');
    expect(item.note).toBe(note);
  });

  it('ユーザーのメモ内の ::rot= はメタデータとして扱わない', () => {
    const h = loadHelpers();
    expect(h.getItemMeta(makeItem('PathItem', { note: U + ' see ::rot=5 in spec' }), 'rot')).toBeNull();
  });
});

describe('getZIndex', () => {
  it('zOrderPosition (1 始まり) を 0 始まりに変換する', () => {
    const h = loadHelpers();
    expect(h.getZIndex({ zOrderPosition: 1 })).toBe(0);
    expect(h.getZIndex({ zOrderPosition: 5 })).toBe(4);
  });

  it('zOrderPosition が取れない場合は 0', () => {
    const h = loadHelpers();
    expect(h.getZIndex({})).toBe(0);
    const throwing = {
      get zOrderPosition() {
        throw new Error('n/a');
      },
    };
    expect(h.getZIndex(throwing)).toBe(0);
  });

  it('zOrderPosition が投げる場合（作成直後）は親 pageItems の位置から算出する', () => {
    const h = loadHelpers();
    const item: Record<string, unknown> = {
      get zOrderPosition() {
        throw new Error('No such element');
      },
    };
    const front = {};
    const back = {};
    // pageItems は前面→背面の順
    item.parent = { pageItems: { length: 3, 0: front, 1: item, 2: back } };
    expect(h.getZIndex(item)).toBe(1);
  });

  it('itemIndex には依存しない（実機に存在しない）', () => {
    const h = loadHelpers();
    expect(h.getZIndex({ itemIndex: 3, zOrderPosition: 2 })).toBe(1);
  });
});

describe('複合パス内部の走査', () => {
  const compound = () => ({
    typename: 'CompoundPathItem',
    name: 'cp',
    note: '',
    pageItems: { length: 0 },
    pathItems: {
      length: 2,
      0: { typename: 'PathItem', name: 'cp-inner-1', note: 'dddddddd-eeee-4fff-8000-111111111111' },
      1: { typename: 'PathItem', name: 'cp-inner-2', note: '' },
    },
  });

  it('_indexContainer が複合パス内部の PathItem を索引する', () => {
    const layer = {
      pageItems: {
        length: 1,
        0: { typename: 'GroupItem', name: 'g', note: '', pageItems: { length: 1, 0: compound() } },
      },
      layers: { length: 0 },
    };
    const index = helpers.buildUUIDIndexFor(layer);
    expect(index['dddddddd-eeee-4fff-8000-111111111111'].name).toBe('cp-inner-1');
  });

  it('iterateAllItems が複合パス内部とサブレイヤーを辿る', () => {
    const names: string[] = [];
    const layer = {
      pageItems: { length: 2, 0: { typename: 'PathItem', name: 'top' }, 1: compound() },
      layers: {
        length: 1,
        0: { pageItems: { length: 1, 0: { typename: 'TextFrame', name: 'in-sublayer' } }, layers: { length: 0 } },
      },
    };
    helpers.iterateAllItems(layer, (item: unknown) => {
      names.push((item as { name: string }).name);
    });
    expect(names).toEqual(['top', 'cp', 'cp-inner-1', 'cp-inner-2', 'in-sublayer']);
  });
});

describe('UUID 重複検出', () => {
  const DUP = 'eeeeeeee-ffff-4000-8111-222222222222';
  const doc = () => ({
    layers: {
      length: 2,
      0: {
        pageItems: { length: 1, 0: { typename: 'PathItem', name: 'original', note: DUP } },
        layers: { length: 0 },
      },
      1: {
        pageItems: {
          length: 2,
          0: { typename: 'PathItem', name: 'copy', note: DUP + '::ai-mcp:rot=10' },
          1: { typename: 'PathItem', name: 'unique', note: 'ffffffff-0000-4111-8222-333333333333' },
        },
        layers: { length: 0 },
      },
    },
  });

  it('getUUIDDuplicates が重複 UUID と出現数を返す', () => {
    const h = loadHelpers();
    h.setActiveDocument(doc());
    expect(h.getUUIDDuplicates()).toEqual([{ uuid: DUP, count: 2 }]);
  });

  it('findItemByUUID は先勝ちで返し、結果に警告を載せる', () => {
    const h = loadHelpers();
    h.setActiveDocument(doc());
    expect(h.findItemByUUID(DUP)?.name).toBe('original');
    h.findItemByUUID(DUP); // 同じ警告は1回だけ
    h.writeResultFile('/r.json', { success: true });
    const r = h.readWrittenResult('/r.json') as { warnings: string[] };
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain(DUP);
    expect(r.warnings[0]).toContain('shared by 2 objects');
  });

  it('重複していない UUID では警告しない', () => {
    const h = loadHelpers();
    h.setActiveDocument(doc());
    expect(h.findItemByUUID('ffffffff-0000-4111-8222-333333333333')?.name).toBe('unique');
    h.writeResultFile('/r.json', { success: true });
    expect(h.readWrittenResult('/r.json')).toEqual({ success: true });
  });
});

describe('colorToObject', () => {
  it('LabColor を lab として返す', () => {
    const h = loadHelpers();
    expect(h.colorToObject({ typename: 'LabColor', l: 50, a: -20, b: 30 })).toEqual({
      type: 'lab',
      l: 50,
      a: -20,
      b: 30,
    });
  });

  it('Lab ベースのスポットカラーの中身も lab になる', () => {
    const h = loadHelpers();
    const spot = {
      typename: 'SpotColor',
      tint: 100,
      spot: { name: 'PANTONE X', color: { typename: 'LabColor', l: 1, a: 2, b: 3 } },
    };
    expect(h.colorToObject(spot)).toEqual({
      type: 'spot',
      name: 'PANTONE X',
      tint: 100,
      color: { type: 'lab', l: 1, a: 2, b: 3 },
    });
  });
});

describe('verifyItem', () => {
  const AB = [0, 100, 100, 0];
  const path = (overrides: Record<string, unknown> = {}) => ({
    typename: 'PathItem',
    name: 'p',
    geometricBounds: [10, 90, 20, 80],
    filled: false,
    stroked: false,
    hidden: false,
    parent: { typename: 'Layer', name: 'L1', visible: true, parent: { typename: 'Document' } },
    ...overrides,
  });

  it('非表示レイヤー上のオブジェクトは visible: false', () => {
    const h = loadHelpers();
    const item = path({ parent: { typename: 'Layer', name: 'Hidden', visible: false, parent: { typename: 'Document' } } });
    expect(h.verifyItem(item, 'artboard-web', AB).visible).toBe(false);
  });

  it('非表示グループ内のオブジェクトは visible: false', () => {
    const h = loadHelpers();
    const item = path({
      parent: {
        typename: 'GroupItem',
        hidden: true,
        parent: { typename: 'Layer', name: 'L1', visible: true, parent: { typename: 'Document' } },
      },
    });
    expect(h.verifyItem(item, 'artboard-web', AB).visible).toBe(false);
  });

  it('親がすべて表示なら visible: true', () => {
    const h = loadHelpers();
    expect(h.verifyItem(path(), 'artboard-web', AB).visible).toBe(true);
  });

  it('TextFrame は文字の塗り色を fill として返す', () => {
    const h = loadHelpers();
    const tf = {
      typename: 'TextFrame',
      name: 't',
      contents: 'Hello',
      kind: 1,
      geometricBounds: [10, 90, 20, 80],
      textRange: {
        characterAttributes: { size: 12, tracking: 0, fillColor: { typename: 'RGBColor', red: 255, green: 0, blue: 0 } },
      },
      parent: { typename: 'Layer', name: 'L1', visible: true, parent: { typename: 'Document' } },
    };
    expect(h.verifyItem(tf, 'artboard-web', AB).fill).toEqual({ type: 'rgb', r: 255, g: 0, b: 0 });
  });

  it('アートボードがない場合は bounds に非アートボード相対であることを明示する', () => {
    const h = loadHelpers();
    const snap = h.verifyItem(path(), 'artboard-web', null);
    expect(snap.bounds).toMatchObject({ x: 10, y: -90, artboardRelative: false });
    expect((snap.bounds as { coordinateNote: string }).coordinateNote).toContain('Not artboard-relative');
    // アートボード相対のときも artboardRelative を明示する（付いていない＝相対、と読ませない）
    expect(h.verifyItem(path(), 'artboard-web', AB).bounds).toEqual({
      x: 10, y: 10, width: 10, height: 10, artboardRelative: true,
    });
  });
});

describe('checkArtboardBounds', () => {
  const AB = [0, 100, 100, 0];

  it('太いストロークでアートボードに掛かっていれば completely outside と言わない', () => {
    const h = loadHelpers();
    // パス自体はアートボード右外（x=102..110）だが、ストロークが x=98 まで掛かる
    const item = { geometricBounds: [102, 60, 110, 40], visibleBounds: [98, 64, 114, 36] };
    const w = h.checkArtboardBounds(item, AB);
    expect(w).toContain('extends beyond');
  });

  it('visibleBounds でも外なら completely outside', () => {
    const h = loadHelpers();
    const item = { geometricBounds: [120, 60, 130, 40], visibleBounds: [118, 62, 132, 38] };
    expect(h.checkArtboardBounds(item, AB)).toContain('completely outside');
  });

  it('visibleBounds が取れなければ geometricBounds で判定する', () => {
    const h = loadHelpers();
    expect(h.checkArtboardBounds({ geometricBounds: [10, 90, 20, 80] }, AB)).toBeNull();
  });
});
