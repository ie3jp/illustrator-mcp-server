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

export const TEXT_CONTENTS_JSX = `
// 改行を Illustrator の段落区切り（CR）にそろえる。MCP の引数で "\\\\n" が 2 文字のまま届くことがあるので、それも改行として扱う
function toTextContents(s) {
  return String(s).replace(/\\\\n/g, "\\n").replace(/\\r\\n?/g, "\\n").replace(/\\n/g, "\\r");
}
`;

export const textRangesSchema = z
  .array(
    z
      .object({
        match: z.string().min(1).describe('Exact text to style, e.g. one word. Case-sensitive. Must exist in the frame (in the new contents, if contents is also given)'),
        occurrence: z.number().int().min(1).optional().describe('Which occurrence to style (1 = first). Omit to style every occurrence'),
        fill: colorSchema.describe('Text color'),
        font_name: z.string().optional().describe('Exact font name as listed by list_fonts, e.g. the bold version of the current font'),
        font_size: z.number().positive().optional().describe('Font size in pt'),
        tracking: z.number().min(-1000).max(10000).optional().describe('Letter spacing in 1/1000 em'),
        baseline_shift: z.number().optional().describe('Baseline shift in pt (positive = up)'),
        underline: z.boolean().optional().describe('Underline on or off'),
      })
      .refine((r) => Object.keys(r).some((k) => k !== 'match' && k !== 'occurrence' && r[k as keyof typeof r] !== undefined), {
        message: 'Give at least one style (fill, font_name, font_size, tracking, baseline_shift or underline)',
      }),
  )
  .min(1)
  .optional()
  .describe(
    'Style only part of the text in a text frame, e.g. one word in another color or in bold. Applied in order, after contents and the whole-frame text properties. If a match or font is not found, nothing is modified. Setting contents again later resets the text to a single style.',
  );

/** COLOR_HELPERS_JSX / TEXT_CONTENTS_JSX と common.jsx に依存する */
export const TEXT_RANGES_JSX = `
// match の開始位置（重なりなし）。occurrence は 1 始まりで、省略時はすべて
function findTextRanges(text, match, occurrence) {
  var all = [];
  var at = text.indexOf(match);
  while (at >= 0) {
    all.push(at);
    at = text.indexOf(match, at + match.length);
  }
  if (typeof occurrence !== "number") return all;
  return occurrence <= all.length ? [all[occurrence - 1]] : [];
}

// 直前の文字に付くインド系文字の記号（母音記号・ハラント・アヌスヴァーラなど）か。
// U+0900-0DFF の各ブロックは 128 文字ごとに同じ並びなので、ブロック内の位置で見る
function isIndicMark(ch) {
  var c = ch ? ch.charCodeAt(0) : 0;
  if (c < 0x0900 || c > 0x0DFF) return false;
  var o = c % 128;
  return o <= 3 || o === 0x3C || (o >= 0x3E && o <= 0x4D) || o === 0x62 || o === 0x63;
}

// 範囲の端が、つながった 1 文字の途中にあるか
function splitsIndicCluster(text, start, length) {
  var end = start + length;
  function cut(i) {
    if (i <= 0 || i >= text.length) return false;
    return isIndicMark(text.charAt(i)) || (text.charCodeAt(i - 1) >= 0x0900 && text.charCodeAt(i - 1) <= 0x0DFF &&
      text.charCodeAt(i - 1) % 128 === 0x4D && text.charCodeAt(i) >= 0x0900 && text.charCodeAt(i) <= 0x0DFF);
  }
  return cut(start) || cut(end);
}

// 変更前にすべての match とフォントを確かめる。問題があれば { error } 、なければ { plan }
function planTextRanges(text, specs) {
  var plan = [];
  for (var i = 0; i < specs.length; i++) {
    var match = toTextContents(specs[i].match);
    var starts = findTextRanges(text, match, specs[i].occurrence);
    if (starts.length === 0) {
      var total = findTextRanges(text, match).length;
      return { error: {
        error: true,
        message: "text_ranges[" + i + "]: " + (total > 0
          ? "'" + specs[i].match + "' occurs only " + total + " time(s), not " + specs[i].occurrence
          : "'" + specs[i].match + "' was not found in the text") + ". Nothing was modified.",
        contents: text
      } };
    }
    var font = null;
    if (specs[i].font_name) {
      try { font = app.textFonts.getByName(specs[i].font_name); } catch(e) { font = null; }
      if (!font) return { error: fontNotFoundResult(specs[i].font_name, true) };
    }
    plan.push({ spec: specs[i], match: match, starts: starts, font: font });
  }
  return { plan: plan };
}

function textRangeAt(tf, start, length) {
  var r = tf.textRange.characters[start];
  r.length = length;
  return r;
}

// 範囲ごとに適用して読み返す。戻り値は範囲ごとの件数
function applyTextRanges(tf, text, plan, failed, warnings) {
  var report = [];
  for (var i = 0; i < plan.length; i++) {
    var p = plan[i];
    var styled = 0;
    var split = false;
    var problem = "";
    for (var k = 0; k < p.starts.length; k++) {
      try {
        var r = textRangeAt(tf, p.starts[k], p.match.length);
        if (r.contents !== p.match) throw new Error("the text at that position is not the requested text");
        var ca = r.characterAttributes;
        if (p.font) ca.textFont = p.font;
        if (typeof p.spec.font_size === "number") ca.size = p.spec.font_size;
        if (typeof p.spec.fill !== "undefined") ca.fillColor = createColor(p.spec.fill);
        if (typeof p.spec.tracking === "number") ca.tracking = p.spec.tracking;
        if (typeof p.spec.baseline_shift === "number") ca.baselineShift = p.spec.baseline_shift;
        if (typeof p.spec.underline === "boolean") ca.underline = p.spec.underline;

        var bad = readTextWhole(tf, function() {
          var back = textRangeAt(tf, p.starts[k], p.match.length).characterAttributes;
          if (p.font && back.textFont.name !== p.font.name) return "font_name";
          if (typeof p.spec.font_size === "number" && Math.abs(back.size - p.spec.font_size) > 0.01) return "font_size";
          if (typeof p.spec.fill !== "undefined" && paintMatches(colorToObject(back.fillColor), p.spec.fill) === false) return "fill";
          if (typeof p.spec.tracking === "number" && Math.abs(back.tracking - p.spec.tracking) > 0.01) return "tracking";
          if (typeof p.spec.baseline_shift === "number" && Math.abs(back.baselineShift - p.spec.baseline_shift) > 0.01) return "baseline_shift";
          if (typeof p.spec.underline === "boolean" && back.underline !== p.spec.underline) return "underline";
          return "";
        });
        if (bad) throw new Error(bad + " did not take the requested value when read back");
        styled++;
        if (splitsIndicCluster(text, p.starts[k], p.match.length)) split = true;
      } catch(e) {
        problem = describeTextReadError(e);
      }
    }
    if (problem) failed.push({ property: "text_ranges[" + i + "]", message: (p.starts.length - styled) + " of " + p.starts.length + " range(s) failed: " + problem });
    if (split) warnings.push("text_ranges[" + i + "]: '" + p.spec.match + "' starts or ends inside a joined letter, so the style may cover more or less than asked. Use the whole word or syllable.");
    report.push({ match: p.spec.match, styled: styled });
  }
  return report;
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
