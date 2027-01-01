/**
 * ツールの JSX を Node 上で実行するための最小限の Illustrator モック。
 * 実機の挙動は再現しない。ツール側の分岐・結果組み立ての検証用。
 */
import * as fs from 'fs';
import * as path from 'path';

const commonJsx = fs.readFileSync(path.resolve(__dirname, '../../../src/jsx/helpers/common.jsx'), 'utf-8');

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Fake = any;

export function coll<T>(items: T[], byName?: (name: string) => T): T[] & { getByName: (n: string) => T } {
  const arr = items as T[] & { getByName: (n: string) => T };
  arr.getByName = (name: string) => {
    if (byName) return byName(name);
    const found = (arr as Fake[]).find((i) => i.name === name);
    if (!found) throw new Error('No such element');
    return found;
  };
  return arr;
}

// ─── 失敗注入 ─────────────────────────────────────────────
// 通常のオブジェクトは代入すれば必ず反映されるため、実機の「書き込み拒否」「黙って無視される代入」
// 「読むと例外」を再現しないと偽成功を見逃す

/** 代入すると例外を投げるプロパティにする（ロック中のオブジェクトなど）。読むと元の値 */
export function rejectWrites<T extends object>(obj: T, prop: string, message = 'Target layer cannot be modified'): T {
  const value = (obj as Fake)[prop];
  Object.defineProperty(obj, prop, {
    configurable: true,
    enumerable: true,
    get: () => value,
    set: () => {
      throw new Error(message);
    },
  });
  return obj;
}

/** 代入しても値が変わらないプロパティにする（GroupItem.fillColor のように代入が子に伝わらない場合） */
export function ignoreWrites<T extends object>(obj: T, prop: string): T {
  const value = (obj as Fake)[prop];
  Object.defineProperty(obj, prop, { configurable: true, enumerable: true, get: () => value, set: () => {} });
  return obj;
}

/** 読むと例外を投げるプロパティにする */
export function throwOnRead<T extends object>(obj: T, prop: string, message = 'No such element'): T {
  Object.defineProperty(obj, prop, {
    configurable: true,
    enumerable: true,
    get: () => {
      throw new Error(message);
    },
    set: () => {},
  });
  return obj;
}

/**
 * 実機の MRAP。長く使った Illustrator では文字属性の読み書きが散発的にこれで失敗する
 * （e.number 1200、message "an Illustrator error occurred: 1346458189 ('MRAP')"。2026 / 30.3.0 実機）
 */
export function mrapError(): Error {
  const e = new Error("an Illustrator error occurred: 1346458189 ('MRAP')") as Error & { number: number };
  e.number = 1200;
  return e;
}

/** 読むと MRAP を投げるプロパティにする。failures 回だけ投げて以後は元の値を返す（省略時はずっと投げる）。代入は無視 */
export function mrapOnRead<T extends object>(obj: T, prop: string, failures = Infinity): T {
  const value = (obj as Fake)[prop];
  let left = failures;
  Object.defineProperty(obj, prop, {
    configurable: true,
    enumerable: true,
    get: () => {
      if (left > 0) {
        left--;
        throw mrapError();
      }
      return value;
    },
    set: () => {},
  });
  return obj;
}

/**
 * PageItem.tags の偽物。実機と同じく add() は名前のないタグを作り、名前にハイフンを使うと例外になる。
 * from を渡すと中身を複写する（duplicate() はタグを継承する）
 */
export function fakeTags(from: Fake = []): Fake {
  const tags: Fake = [];
  tags.add = () => {
    let name = '';
    const tag: Fake = {
      value: '',
      get name() { return name; },
      set name(v: string) {
        if (v.includes('-')) throw new Error("an Illustrator error occurred: 1413959245 ('MNGT')");
        name = v;
      },
      remove: () => tags.splice(tags.indexOf(tag), 1),
    };
    tags.push(tag);
    return tag;
  };
  for (const src of from) {
    const t = tags.add();
    t.name = src.name;
    t.value = src.value;
  }
  return tags;
}

/** 名前でタグの値を返す。なければ undefined */
export function tagValue(item: Fake, name = 'aiMcpId'): string | undefined {
  return item.tags.find((t: Fake) => t.name === name)?.value;
}

/** タグを追加できないアイテムにする（既存のタグは書き換えも不可） */
export function rejectTagWrites<T extends object>(item: T): T {
  const tags = (item as Fake).tags;
  tags.add = () => {
    throw new Error('Target layer cannot be modified');
  };
  for (const t of tags) rejectWrites(t, 'value');
  return item;
}

function detach(item: Fake) {
  if (item.parent && Array.isArray(item.parent.pageItems)) {
    const idx = item.parent.pageItems.indexOf(item);
    if (idx >= 0) item.parent.pageItems.splice(idx, 1);
  }
}

export function makeItem(typename: string, props: Fake = {}): Fake {
  const item: Fake = {
    typename,
    name: '',
    note: '',
    tags: fakeTags(),
    hidden: false,
    locked: false,
    filled: false,
    stroked: false,
    opacity: 100,
    geometricBounds: [0, 0, 10, -10],
    translated: [] as number[][],
    resized: [] as number[][],
    translate(dx: number, dy: number) {
      this.translated.push([dx, dy]);
      const b = this.geometricBounds;
      this.geometricBounds = [b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy];
    },
    resize(sx: number, sy: number) {
      this.resized.push([sx, sy]);
    },
    move(target: Fake) {
      detach(this);
      this.parent = target;
      target.pageItems.push(this);
    },
    moveToBeginning(target: Fake) {
      detach(this);
      this.parent = target;
      target.pageItems.unshift(this);
    },
    remove() {
      detach(this);
    },
    ...props,
  };
  if (!('visibleBounds' in props)) {
    Object.defineProperty(item, 'visibleBounds', { get() { return this.geometricBounds; } });
  }
  return item;
}

export function makeTextFrame(props: Fake = {}): Fake {
  const charAttrs: Fake = { size: 12, tracking: 0, autoLeading: true, leading: 0, fillColor: null, strokeWeight: 0 };
  const paraAttrs: Fake = { justification: undefined };
  // 実機の TextFrame.textRange は文字（characters）・段落（paragraphs）の範囲を持つ。ここでは全体を 1 文字として扱う
  const textRange: Fake = { characterAttributes: charAttrs, paragraphAttributes: paraAttrs };
  textRange.characters = [textRange];
  textRange.paragraphs = [textRange];
  return makeItem('TextFrame', {
    contents: '',
    kind: 1,
    textRange,
    textRanges: [textRange],
    paragraphs: [textRange],
    ...props,
  });
}

export function makeGroup(children: Fake[] = [], props: Fake = {}): Fake {
  const g = makeItem('GroupItem', { pageItems: [] as Fake[], ...props });
  for (const c of children) {
    c.parent = g;
    g.pageItems.push(c);
  }
  if (!('geometricBounds' in props)) {
    Object.defineProperty(g, 'geometricBounds', {
      configurable: true,
      get() {
        const bs = this.pageItems.map((c: Fake) => c.geometricBounds);
        if (bs.length === 0) return [0, 0, 0, 0];
        return [
          Math.min(...bs.map((b: number[]) => b[0])),
          Math.max(...bs.map((b: number[]) => b[1])),
          Math.max(...bs.map((b: number[]) => b[2])),
          Math.min(...bs.map((b: number[]) => b[3])),
        ];
      },
      set() { /* ignore */ },
    });
  }
  return g;
}

export function makeLayer(name = 'Layer 1', props: Fake = {}): Fake {
  const layer: Fake = {
    typename: 'Layer',
    name,
    visible: true,
    printable: true,
    locked: false,
    pageItems: [] as Fake[],
    layers: coll([]),
    parent: null,
    ...props,
  };
  const add = (item: Fake) => {
    item.parent = layer;
    item.layer = layer;
    layer.pageItems.push(item);
    return item;
  };
  layer.addItem = add;
  layer.pathItems = {
    rectangle: (top: number, left: number, w: number, h: number) =>
      add(makeItem('PathItem', { geometricBounds: [left, top, left + w, top - h], filled: true, stroked: true })),
    ellipse: (top: number, left: number, w: number, h: number) =>
      add(makeItem('PathItem', { geometricBounds: [left, top, left + w, top - h], filled: true, stroked: true })),
    add: () => add(makeItem('PathItem', { setEntirePath() {} })),
  };
  layer.textFrames = {
    add: () => add(makeTextFrame()),
    pointText: (p: number[]) => add(makeTextFrame({ geometricBounds: [p[0], p[1] + 10, p[0] + 50, p[1] - 2] })),
    areaText: () => add(makeTextFrame({ kind: 2 })),
    pathText: () => add(makeTextFrame({ kind: 3 })),
  };
  layer.groupItems = { add: () => add(makeGroup()) };
  layer.placedItems = { add: () => add(makeItem('PlacedItem', { file: null })) };
  return layer;
}

export interface FakeDocOptions {
  colorSpace?: 'rgb' | 'cmyk';
  artboardRect?: number[];
  layers?: Fake[];
}

export function makeDoc(opts: FakeDocOptions = {}): Fake {
  const layers = opts.layers ?? [makeLayer()];
  const doc: Fake = {
    typename: 'Document',
    documentColorSpace: opts.colorSpace === 'cmyk' ? 'CMYK' : 'RGB',
    layers: coll(layers),
    activeLayer: layers[0],
    artboards: Object.assign([{ artboardRect: opts.artboardRect ?? [0, 1000, 500, 0] }], {
      getActiveArtboardIndex: () => 0,
    }),
    gradients: {
      add: () => {
        const stops: Fake[] = [{}, {}];
        (stops as Fake).add = () => {
          const s = {};
          stops.push(s);
          return s;
        };
        return { name: '', type: 'LINEAR', gradientStops: stops };
      },
    },
    symbols: coll([]),
    symbolItems: { add: (sym: Fake) => layers[0].addItem(makeItem('SymbolItem', { symbol: sym })) },
  };
  for (const l of layers) l.parent = doc;
  // doc.pathItems / textFrames / pageItems は全レイヤー（サブレイヤー含む）から動的に集める（グループ・複合パス内部を含む）
  const walk = (container: Fake, out: Fake[]) => {
    for (const item of container.pageItems) {
      out.push(item);
      if (item.typename === 'GroupItem') walk(item, out);
      if (item.typename === 'CompoundPathItem') out.push(...item.pathItems);
    }
    if (container.typename === 'Layer') for (const sub of container.layers ?? []) walk(sub, out);
  };
  const all = () => {
    const out: Fake[] = [];
    for (const l of doc.layers) walk(l, out);
    return out;
  };
  // 実機の Document.pageItems は再帰的で、グループの子も複合パス内部の PathItem も含む（issue #52）。
  // Layer.pageItems / GroupItem.pageItems は直下のみ
  Object.defineProperty(doc, 'pageItems', { get: () => all() });
  Object.defineProperty(doc, 'pathItems', { get: () => all().filter((i) => i.typename === 'PathItem') });
  Object.defineProperty(doc, 'textFrames', { get: () => all().filter((i) => i.typename === 'TextFrame') });
  Object.defineProperty(doc, 'rasterItems', { get: () => all().filter((i) => i.typename === 'RasterItem') });
  doc.layers.add = () => {
    const l = makeLayer('');
    l.parent = doc;
    doc.layers.push(l);
    return l;
  };
  return doc;
}

export interface FakeApp {
  version: string;
  documents: Fake[];
  activeDocument: Fake;
  textFonts: Fake;
  open?: (f: Fake) => Fake;
}

export function makeApp(doc: Fake, fonts: Array<{ name: string; family: string }> = []): FakeApp {
  const textFonts = coll(fonts as Fake[], (name: string) => {
    const f = fonts.find((x) => x.name === name);
    if (!f) throw new Error('No such element');
    return f;
  });
  return { version: '30.0', documents: [doc], activeDocument: doc, textFonts };
}

/** JSX を実行して結果オブジェクトを返す（params は readParamsFile が返す内容） */
export function runToolJsx(toolJsx: string, params: Record<string, unknown>, app: FakeApp): Fake {
  const files: Record<string, string> = { __params__: JSON.stringify(params) };
  function FakeFile(this: Fake, p: string) {
    this.path = p;
    this.exists = true;
    this.encoding = '';
    this.open = () => true;
    this.read = () => files[p];
    this.write = (c: string) => {
      files[p] = c;
    };
    this.close = () => {};
  }
  const prelude = `
    var app = G.app;
    var File = G.File;
    var DocumentColorSpace = { RGB: "RGB", CMYK: "CMYK" };
    var TextType = { POINTTEXT: 1, AREATEXT: 2, PATHTEXT: 3 };
    var GradientType = { LINEAR: "LINEAR", RADIAL: "RADIAL" };
    var ElementPlacement = { PLACEATEND: "PLACEATEND", PLACEATBEGINNING: "PLACEATBEGINNING" };
    var SaveOptions = { DONOTSAVECHANGES: "DONOTSAVECHANGES" };
    var StrokeCap = { BUTTENDCAP: 'BUTT', ROUNDENDCAP: 'ROUND', PROJECTINGENDCAP: 'PROJECTING' };
    var Justification = {
      LEFT: "LEFT", CENTER: "CENTER", RIGHT: "RIGHT", FULLJUSTIFY: "FULLJUSTIFY",
      FULLJUSTIFYLASTLINELEFT: "FULLJUSTIFYLASTLINELEFT",
      FULLJUSTIFYLASTLINECENTER: "FULLJUSTIFYLASTLINECENTER",
      FULLJUSTIFYLASTLINERIGHT: "FULLJUSTIFYLASTLINERIGHT"
    };
    function CMYKColor() { this.typename = "CMYKColor"; }
    function RGBColor() { this.typename = "RGBColor"; }
    function GrayColor() { this.typename = "GrayColor"; }
    function NoColor() { this.typename = "NoColor"; }
    function GradientColor() { this.typename = "GradientColor"; }
  `;
  const code = `${prelude}
(function() {
${commonJsx}
var PARAMS_PATH = "__params__";
var RESULT_PATH = "__result__";
${toolJsx}
})();`;
  // eslint-disable-next-line no-new-func
  new Function('G', code)({ app, File: FakeFile });
  const raw = files.__result__;
  if (raw === undefined) throw new Error('JSX did not write a result');
  return JSON.parse(raw);
}
