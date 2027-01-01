import { z } from 'zod';

// --- boolean coerce (MCP クライアントが "true"/"false" 文字列を送る場合の対策) ---

export const coerceBoolean = z.preprocess(
  (val) => {
    if (typeof val === 'string') {
      const normalized = val.trim().toLowerCase();
      if (normalized === 'true') return true;
      if (normalized === 'false') return false;
    }
    return val;
  },
  z.boolean(),
);

// --- 共通 annotations 定数 ---
// - DESTRUCTIVE: 消す、または既存の値・ファイルを上書きしうるもの（オプション次第で上書きするものも含む。hint は "may"）
// - WRITE: 足すだけ、または中身を変えず配置（位置・重ね順・レイヤー）・選択・セッション設定だけを変えるもの
// - READ: 読み取りのみ。ensureUUID() は識別用 UUID をタグに足すが、見た目にも note にも出力にも現れないので
//   readOnlyHint: true のまま（2 回目以降は読むだけなので冪等）。ファイルを書き出すものは READ にしない

export const READ_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export const WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

export const WRITE_IDEMPOTENT_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export const DESTRUCTIVE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
} as const;

// 範囲外の値は Illustrator 側で clamp されるか例外になるか未検証のため、schema で弾く
export const cmykColorSchema = z.object({
  type: z.literal('cmyk').describe('Color type'),
  c: z.number().min(0).max(100).describe('Cyan (0-100)'),
  m: z.number().min(0).max(100).describe('Magenta (0-100)'),
  y: z.number().min(0).max(100).describe('Yellow (0-100)'),
  k: z.number().min(0).max(100).describe('Black (0-100)'),
});

export const rgbColorSchema = z.object({
  type: z.literal('rgb').describe('Color type'),
  r: z.number().min(0).max(255).describe('Red (0-255)'),
  g: z.number().min(0).max(255).describe('Green (0-255)'),
  b: z.number().min(0).max(255).describe('Blue (0-255)'),
});

export const grayColorSchema = z.object({
  type: z.literal('gray').describe('Color type'),
  value: z.number().min(0).max(100).describe('Gray value (0-100)'),
});

const noColorSchema = z.object({
  type: z.literal('none').describe('Color type'),
});

export const colorSchema = z
  .discriminatedUnion('type', [cmykColorSchema, rgbColorSchema, grayColorSchema, noColorSchema])
  .optional();

export const strokeSchema = z
  .object({
    color: colorSchema.describe('Stroke color'),
    width: z.number().optional().describe('Stroke width'),
  })
  .optional();

export const FONT_HELPERS_JSX = `
function findFontCandidates(fontName) {
  var candidates = [];
  var searchLower = fontName.toLowerCase();
  for (var fi = 0; fi < app.textFonts.length; fi++) {
    var f = app.textFonts[fi];
    if (f.name.toLowerCase().indexOf(searchLower) >= 0 ||
        (f.family && f.family.toLowerCase().indexOf(searchLower) >= 0)) {
      candidates.push({ name: f.name, family: f.family });
      if (candidates.length >= 10) break;
    }
  }
  return candidates;
}

// フォント未検出はデフォルトフォントで代用せずエラーにする（警告だと LLM が読み飛ばし別フォントの版が残る）
function fontNotFoundResult(fontName, forModify) {
  var outcome = forModify ? "Nothing was modified." : "Nothing was created.";
  var omit = forModify ? "omit font_name to keep the current font" : "omit font_name to use the default font";
  return {
    error: true,
    message: "Font '" + fontName + "' not found. " + outcome + " font_name must be an exact font name as listed by list_fonts (the 'name' field, e.g. PostScript name 'HelveticaNeue-Bold'). Retry with one of font_candidates, or " + omit + ".",
    font_candidates: findFontCandidates(fontName)
  };
}
`;

export const COLOR_HELPERS_JSX = `
// 文書のカラーモードと異なる色の記録。Illustrator は文書のモードに変換して保存し情報が失われるため、
// 変換は止めずに appendColorSpaceWarnings() で警告として載せる
var _colorSpaceMismatches = [];
var _colorSpaceMismatchKeys = {};
var _colorSpaceDocSpace = null;

function _noteColorSpaceMismatch(colorObj) {
  if (colorObj.type !== "cmyk" && colorObj.type !== "rgb") return;
  if (_colorSpaceDocSpace === null) {
    try {
      _colorSpaceDocSpace = (app.activeDocument.documentColorSpace === DocumentColorSpace.CMYK) ? "cmyk" : "rgb";
    } catch (e) {
      _colorSpaceDocSpace = "";
    }
  }
  if (!_colorSpaceDocSpace || colorObj.type === _colorSpaceDocSpace) return;
  var label = (colorObj.type === "rgb")
    ? "rgb(" + colorObj.r + "," + colorObj.g + "," + colorObj.b + ")"
    : "cmyk(" + colorObj.c + "," + colorObj.m + "," + colorObj.y + "," + colorObj.k + ")";
  if (_colorSpaceMismatchKeys[label]) return;
  _colorSpaceMismatchKeys[label] = true;
  _colorSpaceMismatches.push(label);
}

function appendColorSpaceWarnings(result) {
  if (_colorSpaceMismatches.length === 0 || !result || typeof result !== "object") return result;
  if (!(result.warnings instanceof Array)) result.warnings = [];
  var docLabel = (_colorSpaceDocSpace === "cmyk") ? "CMYK" : "RGB";
  var msg = "Color mode mismatch: " + _colorSpaceMismatches.join(", ") + " specified in a " + docLabel +
    " document. Illustrator converts these to " + docLabel + ", which can shift the color";
  if (_colorSpaceDocSpace === "cmyk") {
    msg += " (e.g. rgb(0,0,0) becomes a 4-color rich black, not K100). Specify {type:'cmyk'} colors in this document.";
  } else {
    msg += ". Specify {type:'rgb'} colors in this document.";
  }
  var v = result.verified;
  if (v && (v.fill || v.stroke)) {
    msg += " The stored values are shown in verified.fill / verified.stroke.";
  } else if (v && v.descendantFills) {
    msg += " The stored values are shown in verified.descendantFills / verified.descendantStrokes.";
  }
  result.warnings.push(msg);
  return result;
}

function createColor(colorObj) {
  if (!colorObj || colorObj.type === "none") return new NoColor();
  _noteColorSpaceMismatch(colorObj);
  if (colorObj.type === "cmyk") {
    var c = new CMYKColor();
    c.cyan = colorObj.c;
    c.magenta = colorObj.m;
    c.yellow = colorObj.y;
    c.black = colorObj.k;
    return c;
  }
  if (colorObj.type === "rgb") {
    var c = new RGBColor();
    c.red = colorObj.r;
    c.green = colorObj.g;
    c.blue = colorObj.b;
    return c;
  }
  if (colorObj.type === "gray") {
    var c = new GrayColor();
    c.gray = colorObj.value;
    return c;
  }
  return new NoColor();
}

function applyOptionalFill(item, colorObj) {
  if (typeof colorObj === "undefined") return;
  if (!colorObj || colorObj.type === "none") {
    item.filled = false;
    return;
  }
  item.fillColor = createColor(colorObj);
  item.filled = true;
}

function applyStroke(item, strokeObj, defaultStroked) {
  if (!strokeObj) {
    item.stroked = defaultStroked;
    return;
  }
  if (typeof strokeObj.width === "number") {
    item.strokeWidth = strokeObj.width;
  }
  if (strokeObj.color && strokeObj.color.type === "none") {
    item.stroked = false;
    return;
  }
  if (strokeObj.color) {
    item.strokeColor = createColor(strokeObj.color);
    item.stroked = true;
  } else if (defaultStroked === true) {
    // 色を省略して線幅だけ指定した場合、defaultStroked が明示的に true のとき（create_line）は
    // 線を出す。線なしの線分は完全に不可視で、成功を返しても何も見えないため。
    // 既存オブジェクトの変更では現在の stroked が渡るので、ここでは触らない
    item.stroked = true;
  }
}
`;

/**
 * ドキュメントの使用色の収集（place_color_chips / place_style_guide 共用）。
 * doc.pathItems はグループ・複合パス内部も含む。特色は tint 違いを別色とし、チップにできない色は skipped に数える。
 */
export const DOCUMENT_COLORS_JSX = `
function _docColorKey(color) {
  var tn = color.typename;
  if (tn === "CMYKColor") return "cmyk_" + Math.round(color.cyan) + "_" + Math.round(color.magenta) + "_" + Math.round(color.yellow) + "_" + Math.round(color.black);
  if (tn === "RGBColor") return "rgb_" + Math.round(color.red) + "_" + Math.round(color.green) + "_" + Math.round(color.blue);
  if (tn === "SpotColor") return "spot_" + color.spot.name + "_" + Math.round(color.tint);
  if (tn === "GrayColor") return "gray_" + Math.round(color.gray);
  if (tn === "LabColor") return "lab_" + Math.round(color.l) + "_" + Math.round(color.a) + "_" + Math.round(color.b);
  return null;
}

function _addDocColor(state, color) {
  if (!color) return;
  var tn = "";
  try { tn = color.typename; } catch (e) { return; }
  if (tn === "NoColor") return;
  if (tn === "GradientColor") {
    var stops = color.gradient.gradientStops;
    for (var gi = 0; gi < stops.length; gi++) {
      try { _addDocColor(state, stops[gi].color); } catch (e) {}
    }
    return;
  }
  var key = _docColorKey(color);
  if (!key) {
    state.skipped[tn] = (state.skipped[tn] || 0) + 1;
    return;
  }
  if (!state.map[key]) {
    state.map[key] = true;
    state.list.push({ color: color, key: key, info: colorToObject(color) });
  }
}

function collectDocumentColors(doc, excludeLayerNames) {
  // textReadLog: 文字色を読めなかったテキスト（その色はチップに出ない）。呼び出し側で結果に付ける
  var state = { map: {}, list: [], skipped: {}, textReadLog: newTextReadLog() };
  function isExcluded(item) {
    var ln = "";
    try { ln = item.layer.name; } catch (e) { return false; }
    for (var xi = 0; xi < excludeLayerNames.length; xi++) {
      if (ln === excludeLayerNames[xi]) return true;
    }
    return false;
  }
  for (var pi = 0; pi < doc.pathItems.length; pi++) {
    var p = doc.pathItems[pi];
    if (isExcluded(p)) continue;
    try { if (p.filled) _addDocColor(state, p.fillColor); } catch (e) {}
    try { if (p.stroked) _addDocColor(state, p.strokeColor); } catch (e) {}
  }
  for (var ti = 0; ti < doc.textFrames.length; ti++) {
    var tf = doc.textFrames[ti];
    if (isExcluded(tf)) continue;
    var paints;
    try {
      paints = readTextUnits(tf, "characters", function(ch) {
        var ca = ch.characterAttributes;
        return { fill: ca.fillColor, stroke: (ca.strokeWeight > 0) ? ca.strokeColor : null };
      }, { units: tf.textRanges, refetch: (function(idx) { return function() { return doc.textFrames[idx]; }; })(ti) });
    } catch (eText) {
      noteTextReadFailure(state.textReadLog, tf, "character colors", eText);
      continue;
    }
    for (var ri = 0; ri < paints.length; ri++) {
      try { _addDocColor(state, paints[ri].fill); } catch (e) {}
      try { if (paints[ri].stroke) _addDocColor(state, paints[ri].stroke); } catch (e) {}
    }
  }
  return state;
}

function docColorLabel(info) {
  if (info.type === "cmyk") return "C" + Math.round(info.c) + " M" + Math.round(info.m) + " Y" + Math.round(info.y) + " K" + Math.round(info.k);
  if (info.type === "rgb") return "R" + Math.round(info.r) + " G" + Math.round(info.g) + " B" + Math.round(info.b);
  if (info.type === "spot") return info.name + (Math.round(info.tint) < 100 ? " " + Math.round(info.tint) + "%" : "");
  if (info.type === "gray") return "Gray " + Math.round(info.value) + "%";
  if (info.type === "lab") return "L" + Math.round(info.l) + " a" + Math.round(info.a) + " b" + Math.round(info.b);
  return "";
}
`;

/**
 * 段落の揃え（ParagraphAttributes.justification）。
 * justify_* はパネルの「均等配置（最終行 左/中央/右揃え）」、justify_all は「両端揃え」
 */
export const justificationSchema = z
  .enum(['left', 'center', 'right', 'justify_left', 'justify_center', 'justify_right', 'justify_all'])
  .optional()
  .describe(
    'Paragraph alignment for all paragraphs: left | center | right, or justified with the last line left/center/right (justify_left, justify_center, justify_right) or all lines forced (justify_all). Justified values only have an effect on area text.',
  );

export const JUSTIFICATION_JSX = `
function applyJustification(tf, name) {
  var map = {
    left: Justification.LEFT,
    center: Justification.CENTER,
    right: Justification.RIGHT,
    justify_left: Justification.FULLJUSTIFYLASTLINELEFT,
    justify_center: Justification.FULLJUSTIFYLASTLINECENTER,
    justify_right: Justification.FULLJUSTIFYLASTLINERIGHT,
    justify_all: Justification.FULLJUSTIFY
  };
  if (typeof map[name] === "undefined") throw new Error("Unknown justification: " + name);
  // テキスト全体の範囲に設定すると全段落に適用される
  tf.textRange.paragraphAttributes.justification = map[name];
}
`;

/**
 * コンポーザー（ParagraphAttributes.composerEngine）。段落パネルのメニューの
 * 「中東言語および南アジア言語コンポーザー」が optyca、「Adobe 日本語 / 欧文コンポーザー」が latinCJK。
 * latinCJK のままだと、インド系文字は結合せず母音記号の位置も崩れる（issue #72。成功として返るため気づきにくい）。
 */
export const composerSchema = z
  .enum(['auto', 'optyca', 'latin_cjk', 'unchanged'])
  .optional()
  .describe(
    'Text composer for the whole frame. "auto" (default) switches to the Middle Eastern & South Asian composer when contents include Indic script (Devanagari, Gujarati, Bengali, Tamil, etc.), which is needed to join the letters correctly, and otherwise leaves the composer as it is. "optyca" always uses that composer; "latin_cjk" switches to the Adobe composer; "unchanged" never switches.',
  );

export const TEXT_COMPOSER_JSX = `
// デーヴァナーガリー (U+0900) からシンハラ文字 (U+0DFF) まで
function hasIndicText(s) {
  return /[\\u0900-\\u0DFF]/.test(String(s));
}

// Illustrator は「その段落の属性がすべて既定値になる」代入をエラーなしで無視する（2026 / 30.8.3 で実測）。
// 既定の latinCJK に戻すとこれに当たる。見た目に影響しない 0.01pt を段落後のアキに入れると、
// 既定値でない属性が残って通る（この場合アキは必ず既定値の 0 なので、上書きしても失うものはない）
function applyLatinComposer(tf) {
  var latin = ComposerEngineType.latinCJKComposer;
  tf.textRange.paragraphAttributes.composerEngine = latin;
  // 参照は毎回 tf.textRange から取り直す。戻り値は、反映されているか
  function fix(idx) {
    var pa;
    try {
      pa = tf.textRange.paragraphs[idx].paragraphAttributes;
      if (pa.composerEngine === latin) return true;
    } catch (eRead) {
      // 空の段落は読めない。書き込みは全体に済んでいるので飛ばす。
      // 内部エラー（MRAP）は反映されたか分からないので、飛ばさない
      if (isIllustratorInternalError(eRead)) throw eRead;
      return true;
    }
    if (pa.spaceAfter === 0) pa.spaceAfter = 0.01;
    pa.composerEngine = latin;
    return tf.textRange.paragraphs[idx].paragraphAttributes.composerEngine === latin;
  }
  var count = tf.textRange.paragraphs.length;
  var stuck = 0;
  for (var i = 0; i < count; i++) {
    var ok;
    try { ok = fix(i); } catch (eFix) {
      if (!isIllustratorInternalError(eFix)) throw eFix;
      ok = fix(i);
    }
    if (!ok) stuck++;
  }
  if (stuck > 0) throw new Error(stuck + " paragraph(s) did not switch to the Adobe composer");
}

// 設定したコンポーザー名を返す（変更不要なら null）。contents を書いた後に呼ぶ
function applyComposer(tf, contents, composer) {
  if (composer === "unchanged") return null;
  if (composer === "latin_cjk") {
    applyLatinComposer(tf);
    return "latin_cjk";
  }
  if (composer !== "optyca" && !hasIndicText(contents)) return null;
  tf.textRange.paragraphAttributes.composerEngine = ComposerEngineType.optycaComposer;
  return "optyca";
}

// 作成済みのテキストを失わないよう、設定できなくても例外にせず warnings で伝える
function applyComposerToResult(tf, contents, composer, result) {
  try {
    var applied = applyComposer(tf, contents, composer);
    if (applied) result.composer = applied;
  } catch (e) {
    if (!(result.warnings instanceof Array)) result.warnings = [];
    result.warnings.push("Could not set the text composer (" + e.message + "). Indic text may not be joined correctly.");
  }
}
`;

export const TEXT_CONTENTS_JSX = `
// 改行を Illustrator の段落区切り（CR）にそろえる。MCP の引数で "\\\\n" が 2 文字のまま届くことがあるので、それも改行として扱う
function toTextContents(s) {
  return String(s).replace(/\\\\n/g, "\\n").replace(/\\r\\n?/g, "\\n").replace(/\\n/g, "\\r");
}
`;

/**
 * 開いている .ai の上書き保存（save_document の save と close_document の save: true で共用）。
 *
 * Document.save() は使わない。既定の保存設定で書き直すため、カラープロファイルの埋め込みが外れ、
 * 旧バージョン形式は現行形式に変わり、PDF 互換なし・非圧縮の設定も失われる（30.8.1 で実測）。
 * 保存直後の colorProfileName は元の値のままで、開き直すまで気づけない。
 * メニューの「保存」は元の設定を引き継ぐ。ほかのメニューコマンドと違って背面・非表示でも動くので
 * （30.8.1 で実測）、前面化は指定しない。失敗した場合は例外になり、保存したことにはならない。
 *
 * 同じパスへ embedICCProfile 付きで saveAs する方法は、プロファイルは残るが旧バージョン形式などが
 * 既定値に変わるので使わない。
 *
 * 成功なら null、保存できなければ error: true の結果を返す。
 */
export const SAVE_IN_PLACE_JSX = `
function isAiDocument(doc) {
  return /\\.ai$/i.test(doc.name);
}

function saveAiInPlace(doc) {
  var file = null;
  try { file = new File(doc.fullName.fsName); } catch (eF) {}
  // 保存先が無いままメニューの「保存」を実行すると「別名で保存」パネルが開いて止まる
  if (!file || !file.exists) {
    return {
      error: true,
      message: "The document has no file on disk to overwrite. Nothing was saved. Use save_document (mode: 'save_as') with a path."
    };
  }
  if (file.readonly) {
    return {
      error: true,
      path: file.fsName,
      message: "The file is read-only: " + file.fsName + ". Nothing was saved. Use save_document (mode: 'save_as') with another path."
    };
  }
  app.activeDocument = doc;
  executeMenuCommandSafe("save");
  if (doc.saved === false) {
    return {
      error: true,
      path: file.fsName,
      message: "Illustrator did not save the document: " + file.fsName + ". Bring Illustrator to the front and try again, or use save_document (mode: 'save_as')."
    };
  }
  return null;
}
`;
