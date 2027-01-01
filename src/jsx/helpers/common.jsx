// ============================================================
// common.jsx — 共通ヘルパー（ExtendScript ES3 準拠）
// ============================================================

// --- JSON ポリフィル ---

function jsonStringify(obj) {
  if (obj === null || obj === void 0) return "null";
  var t = typeof obj;
  if (t === "boolean") return String(obj);
  if (t === "number") {
    if (isNaN(obj) || !isFinite(obj)) return "null";
    return String(obj);
  }
  if (t === "string") return _jsonEscapeString(obj);
  if (obj instanceof Array) {
    var parts = [];
    for (var i = 0; i < obj.length; i++) {
      parts.push(jsonStringify(obj[i]));
    }
    return "[" + parts.join(",") + "]";
  }
  if (t === "object") {
    var keys = [];
    for (var k in obj) {
      if (obj.hasOwnProperty(k)) {
        keys.push(_jsonEscapeString(k) + ":" + jsonStringify(obj[k]));
      }
    }
    return "{" + keys.join(",") + "}";
  }
  return "null";
}

function _jsonEscapeString(s) {
  var result = [];
  result.push('"');
  for (var i = 0; i < s.length; i++) {
    var c = s.charAt(i);
    if (c === '"') { result.push('\\"'); }
    else if (c === '\\') { result.push('\\\\'); }
    else if (c === '\n') { result.push('\\n'); }
    else if (c === '\r') { result.push('\\r'); }
    else if (c === '\t') { result.push('\\t'); }
    else {
      var code = s.charCodeAt(i);
      if (code < 32) {
        var hex = code.toString(16);
        while (hex.length < 4) hex = "0" + hex;
        result.push("\\u" + hex);
      } else {
        result.push(c);
      }
    }
  }
  result.push('"');
  return result.join("");
}

function jsonParse(str) {
  // ES3 には JSON がないため eval で読む。入力は MCP Server が書いた JSON ファイルのみ
  if (typeof str !== "string" || str.length === 0) return null;
  if (str.charCodeAt(0) === 0xFEFF) str = str.substring(1);
  return eval("(" + str + ")"); // eslint-disable-line no-eval
}

// --- ファイル I/O ---

function readParamsFile(filePath) {
  var f = new File(filePath);
  f.encoding = "UTF-8";
  if (!f.open("r")) {
    throw new Error("Cannot open params file: " + filePath);
  }
  var content = f.read();
  f.close();
  return jsonParse(content);
}

function writeResultFile(filePath, result) {
  // 未検証バージョン・UUID 重複の警告を添える（配列の結果には付けられない）
  if (result && typeof result === "object" && !(result instanceof Array)) {
    var extraWarnings = [];
    if (_versionWarning) extraWarnings.push(_versionWarning);
    for (var wi = 0; wi < _uuidAmbiguityWarnings.length; wi++) {
      extraWarnings.push(_uuidAmbiguityWarnings[wi]);
    }
    if (_uuidWriteFailures.length > 0) {
      var shown = _uuidWriteFailures.slice(0, 5).join(", ") + (_uuidWriteFailures.length > 5 ? ", ..." : "");
      extraWarnings.push(_uuidWriteFailures.length + " object(s) could not store its UUID: " +
        shown + ". The returned UUIDs for these will not resolve in later calls.");
    }
    if (extraWarnings.length > 0) {
      if (!(result.warnings instanceof Array)) result.warnings = [];
      for (var wj = 0; wj < extraWarnings.length; wj++) {
        result.warnings.push(extraWarnings[wj]);
      }
    }
  }

  var f = new File(filePath);
  f.encoding = "UTF-8";
  if (!f.open("w")) {
    throw new Error("Cannot open result file for writing: " + filePath);
  }
  f.write(jsonStringify(result));
  f.close();
}

// --- UUID 管理 ---

function generateUUID() {
  // ExtendScript 用の簡易 UUID v4 生成
  var chars = "0123456789abcdef";
  var segments = [8, 4, 4, 4, 12];
  var parts = [];
  for (var i = 0; i < segments.length; i++) {
    var seg = [];
    for (var j = 0; j < segments[i]; j++) {
      seg.push(chars.charAt(Math.floor(Math.random() * 16)));
    }
    parts.push(seg.join(""));
  }
  // version 4 marker
  parts[2] = "4" + parts[2].substring(1);
  // variant bits
  var v = parseInt(parts[3].charAt(0), 16);
  v = (v & 0x3) | 0x8;
  parts[3] = v.toString(16) + parts[3].substring(1);
  return parts.join("-");
}

// --- ID とメタデータの保存先 ---
// 永続 ID は PageItem.tags に持つ。note は LaTeX2AI など他のプラグインが自分のデータを置く場所なので書かない（#84）。
// native PageItem.uuid は使えない: 連番で別文書と衝突し、開き直すと別のアイテムを指しうる（実機確認）。
// タグ名にハイフンは使えない（MNGT エラーになる。実機確認）
//
// 1.14.0 以前は note の先頭に書いていた。その ID とメタデータは今も読む（タグがあればタグを優先）:
//   "<UUID>" / "<UUID>::ai-mcp:key=value" / "<UUID> <ユーザーのメモ>::ai-mcp:key=value" / 旧 "<UUID>::key=value"

var UUID_TAG_NAME = "aiMcpId";
var META_TAG_NAMES = { rot: "aiMcpRot" };
var NOTE_UUID_SEPARATOR = " ";
var NOTE_META_NAMESPACE = "ai-mcp:";

// リンク配置やラスターには最初から別のタグがあるため名前で探す。
// getByName() はタグが無いと例外になり、1000 個で約 0.5 秒かかる（実機計測）ので使わない
function _findItemTag(item, name) {
  try {
    var tags = item.tags;
    for (var i = 0; i < tags.length; i++) {
      if (tags[i].name === name) return tags[i];
    }
  } catch(e) {}
  return null;
}

function _readItemTag(item, name) {
  var tag = _findItemTag(item, name);
  if (!tag) return "";
  try { return String(tag.value || ""); } catch(e) { return ""; }
}

// タグへ書き込み、読み返して確かめる（代入が例外になる、または無視されることがある）
function _writeItemTag(item, name, value) {
  var tag = _findItemTag(item, name);
  var added = false;
  try {
    if (!tag) {
      tag = item.tags.add();
      added = true;
      tag.name = name;
    }
    tag.value = value;
  } catch(e) {
    // 途中で失敗すると名前のないタグが残る（実機確認）
    if (added) { try { tag.remove(); } catch(e2) {} }
    return false;
  }
  return _readItemTag(item, name) === value;
}

function _isUUID(str) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(str);
}

function _readNote(item) {
  try { return item.note || ""; } catch(e) { return ""; /* note がないオブジェクトもある */ }
}

function extractUUIDFromNote(note) {
  if (!note || note.length < 36) return "";
  var head = note.substring(0, 36);
  return _isUUID(head) ? head : "";
}

// アイテムの ID を返す。なければ ""（付与はしない）
function getItemUUID(item) {
  var uuid = _readItemTag(item, UUID_TAG_NAME);
  if (_isUUID(uuid)) return uuid;
  return extractUUIDFromNote(_readNote(item));
}

// メタデータタグの位置を返す（名前空間付き優先、なければ旧フォーマット）。見つからなければ null
function _findNoteMetaTag(note, key) {
  if (!note) return null;
  var nsTag = "::" + NOTE_META_NAMESPACE + key + "=";
  var idx = note.indexOf(nsTag);
  if (idx >= 0) return { index: idx, tag: nsTag };
  // 旧フォーマット: "<UUID>::key=value::..."
  if (extractUUIDFromNote(note) && note.substring(36, 38) === "::") {
    var legacyTag = "::" + key + "=";
    var lidx = note.indexOf(legacyTag, 36);
    if (lidx >= 0) return { index: lidx, tag: legacyTag };
  }
  return null;
}

function getNoteMeta(note, key) {
  var found = _findNoteMetaTag(note, key);
  if (!found) return null;
  var start = found.index + found.tag.length;
  var end = note.indexOf("::", start);
  return end < 0 ? note.substring(start) : note.substring(start, end);
}

function getItemMeta(item, key) {
  return _readItemTag(item, META_TAG_NAMES[key]) || getNoteMeta(_readNote(item), key);
}

// 保存できなければ false
function setItemMeta(item, key, value) {
  return _writeItemTag(item, META_TAG_NAMES[key], value);
}

// 1.14.0 以前が XML の note（LaTeX2AI など）の前に付けた ID を外し、プラグインが読める元の note に戻す。
// ID とメタデータは先にタグへ移し、移せなければ note に触らない。
// ユーザーのメモは ID が付いていても壊れないので、そのままにする
function _restorePluginNote(item) {
  var note = _readNote(item);
  var uuid = extractUUIDFromNote(note);
  if (!uuid || note.substring(36, 37) !== NOTE_UUID_SEPARATOR) return;
  var original = note.substring(37);
  if (!/^\s*<[!?a-zA-Z]/.test(original)) return;

  if (!_isUUID(_readItemTag(item, UUID_TAG_NAME)) && !_writeItemTag(item, UUID_TAG_NAME, uuid)) return;
  var rot = /::ai-mcp:rot=(-?[0-9.]+)$/.exec(original);
  if (rot) {
    if (!_readItemTag(item, META_TAG_NAMES.rot) && !setItemMeta(item, "rot", rot[1])) return;
    original = original.substring(0, rot.index);
  }
  try { item.note = original; } catch(e) {}
}

// 保存できなかった UUID は後で解決できないため、writeResultFile() が警告として結果に付ける
var _uuidWriteFailures = [];

function _describeItemForWarning(item) {
  var label = "";
  try { label = getItemType(item); } catch(e) {}
  try { if (item.name) label += " '" + item.name + "'"; } catch(e2) {}
  return label;
}

// UUID がなければ付与する
function ensureUUID(pageItem) {
  _restorePluginNote(pageItem);
  var uuid = getItemUUID(pageItem);
  if (uuid) return uuid;

  uuid = generateUUID();
  if (!_writeItemTag(pageItem, UUID_TAG_NAME, uuid)) {
    _uuidWriteFailures.push(_describeItemForWarning(pageItem));
  }
  return uuid;
}

// UUID を差し替えて新しい UUID を返す（保存できなければ null）。
// note に古い ID が残っていてもタグが優先される
function reassignUUID(pageItem) {
  _restorePluginNote(pageItem);
  var uuid = generateUUID();
  return _writeItemTag(pageItem, UUID_TAG_NAME, uuid) ? uuid : null;
}

// アイテム自身と、グループ・複合パス内の子孫（サブグループも含む）を配列で返す
function collectItemWithDescendants(item) {
  var list = [item];
  if (item.typename === "GroupItem") {
    iterateAllItems(item, function(child) { list.push(child); });
  } else if (item.typename === "CompoundPathItem") {
    for (var cp = 0; cp < item.pathItems.length; cp++) list.push(item.pathItems[cp]);
  }
  return list;
}

// duplicate() は UUID のタグ（旧形式は note）を継承するため、複製と子孫の UUID を振り直す。
// UUID のないアイテムには付けない。振り直せず原本と同じ UUID のまま残ったものを
// [{ uuid, type, name }] で返す（放置すると UUID 指定の操作が原本を選びうる）
function reassignUUIDDeep(item) {
  var failures = [];
  var list = collectItemWithDescendants(item);
  for (var i = 0; i < list.length; i++) {
    var oldUuid = getItemUUID(list[i]);
    if (oldUuid && !reassignUUID(list[i])) {
      var f = { uuid: oldUuid, type: "", name: "" };
      try { f.type = getItemType(list[i]); } catch(e2) {}
      try { f.name = list[i].name || ""; } catch(e3) {}
      failures.push(f);
    }
  }
  return failures;
}

// reassignUUIDDeep() の失敗を警告文にする。失敗がなければ null
function uuidReassignWarning(failures, label) {
  if (!failures || failures.length === 0) return null;
  var parts = [];
  for (var i = 0; i < failures.length; i++) {
    parts.push(failures[i].type + (failures[i].name ? " '" + failures[i].name + "'" : "") + " " + failures[i].uuid);
  }
  return label + ": " + failures.length + " object(s) kept the source's UUID because it could not be rewritten (" +
    parts.join(", ") + "). Operations by these UUIDs may pick the original instead of the copy.";
}

// --- カラー変換 ---

function colorToObject(color) {
  if (color === void 0 || color === null) return { type: "none" };

  var tn = color.typename;
  if (tn === "CMYKColor") {
    return { type: "cmyk", c: color.cyan, m: color.magenta, y: color.yellow, k: color.black };
  }
  if (tn === "RGBColor") {
    return { type: "rgb", r: color.red, g: color.green, b: color.blue };
  }
  if (tn === "SpotColor") {
    return {
      type: "spot",
      name: color.spot.name,
      tint: color.tint,
      color: colorToObject(color.spot.color)
    };
  }
  if (tn === "GradientColor") {
    var stops = [];
    var grad = color.gradient;
    for (var i = 0; i < grad.gradientStops.length; i++) {
      var gs = grad.gradientStops[i];
      stops.push({
        color: colorToObject(gs.color),
        midPoint: gs.midPoint,
        rampPoint: gs.rampPoint
      });
    }
    return {
      type: "gradient",
      name: grad.name,
      gradientType: grad.type.toString(),
      stops: stops
    };
  }
  if (tn === "PatternColor") {
    return { type: "pattern", name: color.pattern.name };
  }
  if (tn === "GrayColor") {
    return { type: "gray", value: color.gray };
  }
  if (tn === "LabColor") {
    return { type: "lab", l: color.l, a: color.a, b: color.b };
  }
  if (tn === "NoColor") {
    return { type: "none" };
  }
  return { type: "unknown", typename: tn || "undefined" };
}

// colorToObject() の結果を同一色ごとにまとめ、count の多い順に返す（渡した要素に count を書き込む）
function summarizeColors(colors) {
  var byKey = {};
  var list = [];
  for (var i = 0; i < colors.length; i++) {
    var key = jsonStringify(colors[i]);
    if (byKey[key]) {
      byKey[key].count++;
    } else {
      var entry = colors[i];
      entry.count = 1;
      byKey[key] = entry;
      list.push(entry);
    }
  }
  list.sort(function(a, b) { return b.count - a.count; });
  return list;
}

// --- 画像のピクセル数 ---

// geometricBounds は回転で膨らんだ AABB なので、変形行列（1px あたりの pt）で
// AABB 幅 = W*|a| + H*|c|、高さ = W*|b| + H*|d| を解いてピクセル数 W,H を求める。45° 付近など解けなければ null
function pixelSizeFromMatrix(m, aabbW, aabbH) {
  var a = Math.abs(m.mValueA), b = Math.abs(m.mValueB);
  var c = Math.abs(m.mValueC), d = Math.abs(m.mValueD);
  var det = a * d - c * b;
  var scale = Math.max(a * d, c * b);
  if (scale <= 0 || Math.abs(det) < scale * 1e-3) return null;
  var w = (aabbW * d - c * aabbH) / det;
  var h = (a * aabbH - b * aabbW) / det;
  if (!(w > 0) || !(h > 0)) return null;
  return { width: Math.round(w), height: Math.round(h) };
}

// --- バウンディングボックス ---

// デフォルト: アートボード相対・Y軸下向き正（Web座標系）
function getBoundsWebCoord(item, artboardRect) {
  var b = item.geometricBounds; // [left, top, right, bottom] （Illustrator座標: Y軸上向き正）
  if (artboardRect) {
    // アートボード相対座標に変換
    var abLeft = artboardRect[0];
    var abTop = artboardRect[1];
    return {
      x: b[0] - abLeft,
      y: -(b[1] - abTop),  // Y 反転
      width: b[2] - b[0],
      height: b[1] - b[3],  // top - bottom (Illustrator座標では top > bottom)
      // false のときだけ付けると「付いていない＝相対である」と読ませることになるので常に出す
      artboardRelative: true
    };
  }
  // アートボードなし: ドキュメント座標の Y だけ反転。どのアートボードにも属さないアイテムは
  // artboard-web 指定でもここに来るため、アートボード相対でないことを結果に明示する
  return {
    x: b[0],
    y: -b[1],
    width: b[2] - b[0],
    height: b[1] - b[3],
    artboardRelative: false,
    coordinateNote: "Not artboard-relative (no artboard resolved, e.g. the object's center is outside every artboard): x/y are document coordinates with Y flipped (Y down)."
  };
}

// ドキュメント座標（Illustratorネイティブ）
function getBoundsDocCoord(item) {
  var b = item.geometricBounds;
  return {
    x: b[0],
    y: b[1],
    width: b[2] - b[0],
    height: b[1] - b[3]
  };
}

function getBounds(item, coordSystem, artboardRect) {
  if (coordSystem === "document") {
    return getBoundsDocCoord(item);
  }
  return getBoundsWebCoord(item, artboardRect);
}

// --- アートボード関連 ---

function getActiveArtboardRect() {
  var doc = app.activeDocument;
  var abIdx = doc.artboards.getActiveArtboardIndex();
  return doc.artboards[abIdx].artboardRect;
}

function getArtboardRectByIndex(index) {
  var rects = _getArtboardRects();
  if (index >= 0 && index < rects.length) {
    return rects[index];
  }
  return null;
}

// アートボード矩形キャッシュ（同一 JSX 実行内で再利用）
var _artboardRectsCache = null;

function invalidateArtboardCache() {
  _artboardRectsCache = null;
}

function _getArtboardRects() {
  if (!_artboardRectsCache) {
    _artboardRectsCache = [];
    var doc = app.activeDocument;
    for (var i = 0; i < doc.artboards.length; i++) {
      _artboardRectsCache.push(doc.artboards[i].artboardRect);
    }
  }
  return _artboardRectsCache;
}

// アイテムがどのアートボードに属するか判定（中心座標ベース）
function getArtboardIndexForItem(item) {
  var rects = _getArtboardRects();
  var b = item.geometricBounds;
  var cx = (b[0] + b[2]) / 2;
  var cy = (b[1] + b[3]) / 2;

  for (var i = 0; i < rects.length; i++) {
    var r = rects[i];
    if (cx >= r[0] && cx <= r[2] && cy <= r[1] && cy >= r[3]) {
      return i;
    }
  }
  return -1; // アートボード外
}

// --- バージョンチェック ---

// 動作下限 Illustrator 2020。使う API はすべて v24 以前からある（公式 scripting changelog の API 追加も 24.0 が最後）
var MIN_ILLUSTRATOR_VERSION = 24;

// 実機検証済みの下限 Illustrator 2024。これ未満は警告付きで実行する
var VERIFIED_ILLUSTRATOR_VERSION = 28;

// writeResultFile() が全ツールの結果に付与する
var _versionWarning = null;

function checkIllustratorVersion() {
  var ver = parseInt(app.version.split(".")[0], 10);
  if (isNaN(ver) || ver < MIN_ILLUSTRATOR_VERSION) {
    return {
      error: true,
      message: "Illustrator 2020 (v24) or later is required (current: " + app.version + ")"
    };
  }
  if (ver < VERIFIED_ILLUSTRATOR_VERSION) {
    _versionWarning =
      "Illustrator " + app.version + " is below the verified baseline. " +
      "This server is tested only on Illustrator 2024 (v28) and later. " +
      "Older versions are expected to work but are unverified \u2014 " +
      "please report anything broken at https://github.com/ie3jp/illustrator-mcp-server/issues";
  }
  return null;
}

// --- ドキュメント存在チェック ---

function checkDocumentOpen() {
  if (app.documents.length === 0) {
    return { error: true, message: "No document is open. Please open a file in Illustrator." };
  }
  return null;
}

// --- 共通の前提条件チェック ---

function preflightChecks() {
  var verErr = checkIllustratorVersion();
  if (verErr) return verErr;
  var docErr = checkDocumentOpen();
  if (docErr) return docErr;
  return null;
}

// --- フォアグラウンド必須メニューコマンド実行 ---

// executeMenuCommand は Illustrator が前面でないと失敗するため、失敗時は前面維持を案内する
function executeMenuCommandSafe(command) {
  try {
    app.executeMenuCommand(command);
  } catch (e) {
    throw new Error(
      "Menu command \"" + command + "\" failed. " +
      "Illustrator must be in the foreground during execution. " +
      "Please do not switch windows while the operation is running. " +
      "(コマンド \"" + command + "\" に失敗しました。実行中は Illustrator を前面に保ち、ウィンドウを切り替えないでください)" +
      " / Original error: " + e.message
    );
  }
}

// "TrimMark v25" → レガシー "TrimMark" の順に試す
function executeTrimMark() {
  try {
    executeMenuCommandSafe("TrimMark v25");
  } catch (e1) {
    executeMenuCommandSafe("TrimMark");
  }
}

// --- オブジェクトタイプ判定 ---

function getItemType(item) {
  var tn = item.typename;
  if (tn === "TextFrame") return "text";
  if (tn === "PathItem") return "path";
  if (tn === "CompoundPathItem") return "compound-path";
  if (tn === "PlacedItem" || tn === "RasterItem") return "image";
  if (tn === "GroupItem") return "group";
  if (tn === "SymbolItem") return "symbol";
  return "other";
}

// --- zIndex 計算 ---
// 親コンテナ内の 0 始まり・背面→前面の昇順。以下いずれも実機確認済み:
// - PageItem.itemIndex は存在しない。zOrderPosition は 1 始まり・背面が 1
// - 同一 JSX 内で作成直後のアイテムは zOrderPosition が "No such element" を投げるため、
//   親の pageItems（前面→背面）から同一参照を探す

function getZIndex(item) {
  try {
    var pos = item.zOrderPosition;
    if (typeof pos === "number" && !isNaN(pos) && pos >= 1) return pos - 1;
  } catch(e) {}
  try {
    var siblings = item.parent.pageItems;
    var total = siblings.length;
    for (var i = 0; i < total; i++) {
      if (siblings[i] == item) return total - 1 - i;
    }
  } catch(e2) {}
  return 0;
}

// --- UUID 検索（インデックス付き） ---

// 同一 JSX 実行内で UUID→item マップを遅延構築し、2回目以降は O(1) で引く
var _uuidIndex = null;

// uuid → 出現数（2 以上のみ）。duplicate() やコピー&ペーストは ID を継承するため重複しうる。
// インデックス自体は先勝ち（上のレイヤー・前面側）
var _uuidDuplicates = null;

// writeResultFile() が結果に付与する
var _uuidAmbiguityWarnings = [];

function _resetUUIDIndex() {
  _uuidIndex = {};
  _uuidDuplicates = {};
}

function _buildUUIDIndex() {
  _resetUUIDIndex();
  var doc = app.activeDocument;
  for (var li = 0; li < doc.layers.length; li++) {
    _indexContainer(doc.layers[li]);
  }
}

function _indexItem(item) {
  try {
    var uid = getItemUUID(item);
    if (uid) {
      if (!_uuidIndex[uid]) {
        _uuidIndex[uid] = item;
      } else {
        _uuidDuplicates[uid] = (_uuidDuplicates[uid] || 1) + 1;
      }
    }
  } catch(e) {}
}

function _indexContainer(container) {
  for (var i = 0; i < container.pageItems.length; i++) {
    var item = container.pageItems[i];
    _indexItem(item);
    try {
      if (item.typename === "GroupItem") {
        _indexContainer(item);
      } else if (item.typename === "CompoundPathItem") {
        // pageItems は複合パス内部の PathItem を含まない（実機確認済み）
        for (var pi = 0; pi < item.pathItems.length; pi++) {
          _indexItem(item.pathItems[pi]);
        }
      }
    } catch(e) {}
  }
  // サブレイヤーは pageItems ではなく layers にある
  try {
    if (container.layers && container.layers.length > 0) {
      for (var sl = 0; sl < container.layers.length; sl++) {
        _indexContainer(container.layers[sl]);
      }
    }
  } catch(e) {}
}

function findItemByUUID(uuid) {
  if (!_uuidIndex) _buildUUIDIndex();
  var item = _uuidIndex[uuid] || null;
  if (item) _restorePluginNote(item);
  if (item && _uuidDuplicates && _uuidDuplicates[uuid]) {
    var msg = "UUID " + uuid + " is shared by " + _uuidDuplicates[uuid] +
      " objects (duplicate/copy-paste also copies the stored UUID). " +
      "The first match in layer order (top layer, frontmost first) was used; it may not be the object you meant.";
    var seen = false;
    for (var i = 0; i < _uuidAmbiguityWarnings.length; i++) {
      if (_uuidAmbiguityWarnings[i] === msg) { seen = true; break; }
    }
    if (!seen) _uuidAmbiguityWarnings.push(msg);
  }
  return item;
}

// 重複している UUID の一覧を返す: [{ uuid: string, count: number }]
function getUUIDDuplicates() {
  if (!_uuidIndex) _buildUUIDIndex();
  var list = [];
  if (!_uuidDuplicates) return list;
  for (var uid in _uuidDuplicates) {
    if (_uuidDuplicates.hasOwnProperty(uid)) {
      list.push({ uuid: uid, count: _uuidDuplicates[uid] });
    }
  }
  return list;
}

// --- リンク配置の埋め込み ---

// embed() すると placed は無効になるため、仮の名前を付けて変換後のアイテムを探す。
// 画像は RasterItem、ベクターの PDF は GroupItem になる（実機確認）。見つからなければ null
function embedPlacedItem(doc, placed, finalName) {
  var marker = "__embed_" + (new Date()).getTime();
  placed.name = marker;
  placed.embed();
  var collections = [doc.rasterItems, doc.groupItems, doc.pageItems];
  for (var ci = 0; ci < collections.length; ci++) {
    for (var i = 0; i < collections[ci].length; i++) {
      if (collections[ci][i].name === marker) {
        var found = collections[ci][i];
        found.name = finalName || "";
        return found;
      }
    }
  }
  return null;
}

// --- レイヤー解決 ---

// トップレベルレイヤーのうち名前が一致するもののインデックスを全件返す（上から順）。
// getByName() は最初の 1 件しか返さず、同名レイヤーの存在に気づけない
function findTopLevelLayerIndices(doc, name) {
  var result = [];
  for (var li = 0; li < doc.layers.length; li++) {
    if (doc.layers[li].name === name) result.push(li);
  }
  return result;
}

// 名前でトップレベルレイヤーを解決する。見つからなければ null。
// 同名が複数あるときは最上位（index 最小。getByName と同じ）を返し、warnings 配列に警告を積む
function resolveTopLevelLayer(doc, name, warnings) {
  var indices = findTopLevelLayerIndices(doc, name);
  if (indices.length === 0) return null;
  if (indices.length > 1 && warnings) {
    warnings.push(indices.length + " top-level layers are named '" + name + "'; used the topmost one (position " + indices[0] + "). Rename layers to make them unique.");
  }
  return { layer: doc.layers[indices[0]], index: indices[0] };
}

function resolveTargetLayer(doc, layerName) {
  if (!layerName) return doc.activeLayer;
  try {
    return doc.layers.getByName(layerName);
  } catch (e) {
    var nl = doc.layers.add();
    nl.name = layerName;
    return nl;
  }
}

// --- 座標変換（Web → Illustrator ネイティブ） ---

function webToAiPoint(x, y, coordSystem, artboardRect) {
  if (coordSystem === "artboard-web" && artboardRect) {
    return [artboardRect[0] + x, artboardRect[1] + (-y)];
  }
  return [x, y];
}

// --- 親レイヤー名取得 ---

function getParentLayerName(item) {
  var obj = item.parent;
  while (obj) {
    if (obj.typename === "Layer") return obj.name;
    try { obj = obj.parent; } catch(e) { break; }
  }
  return "";
}

// --- テキストフレーム種別 ---

function getTextKind(tf) {
  try {
    if (tf.kind === TextType.POINTTEXT) return "point";
    if (tf.kind === TextType.AREATEXT) return "area";
    if (tf.kind === TextType.PATHTEXT) return "path";
  } catch(e) {}
  return "unknown";
}

// --- 文字属性の読み取り（MRAP 対策） ---
// 長く使った Illustrator では、文字属性（characterAttributes / paragraphAttributes）の読み書きが
// "an Illustrator error occurred: 1346458189 ('MRAP')"（e.number 1200）で散発的に失敗する（2026 / 30.3.0 実機）。
// 実機で確かめたこと:
// - tf.characters / tf.textRanges は一度失敗すると、文書から tf を取り直しても、次の呼び出しでも失敗し続ける
// - 毎回新しく作られる tf.textRange（とその characters / paragraphs）から読み直すとほぼ読める
//   （1 文字ずつの読み取りで初回失敗 32 回中 31 回が回復。tf ごと文書から取り直した側は 16/16、同じ tf だと 15/16。
//    全体の属性は tf ごと取り直すと 13/16、同じ tf の textRange だと 2/4、同じ characterAttributes の読み直しは 0/3）
// - 呼び出しの間隔・前面化・$.gc()・app.redraw()・$.sleep() では変わらない
// 読めなかった値を既定値で埋めると「成功したのに値が違う」結果になるので、読めなかったことを記録して失敗として返す

// Illustrator 内部のエラー（"an Illustrator error occurred: ..."）か。値が無いことを表す例外（手動カーニング無しの 9551 など）とは区別する
function isIllustratorInternalError(e) {
  if (!e) return false;
  if (e.number === 1200) return true;
  var m = String(e.message || "");
  return m.indexOf("MRAP") >= 0 || m.indexOf("1346458189") >= 0;
}

var TEXT_READ_FAILURE_NOTE = "Illustrator raised an internal scripting error while reading text attributes " +
  "(typically \"an Illustrator error occurred: 1346458189 ('MRAP')\"), even after re-reading through fresh references. " +
  "Values for these text objects were not read, so the result is incomplete. " +
  "The error becomes more frequent the longer an Illustrator session runs; restarting Illustrator is the reported remedy.";

// 例外の説明。内部エラーなら注記を付ける
function describeTextReadError(e) {
  var msg = (e && e.message) ? String(e.message) : String(e);
  return isIllustratorInternalError(e) ? msg + " -- " + TEXT_READ_FAILURE_NOTE : msg;
}

// tf の文字列全体（tf.textRange）を reader(textRange) で読む。混在する属性は先頭文字の値になる（実機）。
// 内部エラーなら refetch()（省略時は tf）から新しい textRange を取って 1 度だけ読み直す
function readTextWhole(tf, reader, refetch) {
  try {
    return reader(tf.textRange);
  } catch (e) {
    if (!isIllustratorInternalError(e)) throw e;
    return reader((refetch ? refetch() : tf).textRange);
  }
}

// tf の文字（unit = "characters"）または段落（"paragraphs"）を 1 つずつ reader(range, index) で読み、結果を配列で返す。
// opts.units は最初に読むコレクション（tf.textRanges / tf.characters / tf.paragraphs など、各ツールが従来読んでいたもの）。
// 平常時の Illustrator への触り方を変えないため、最初はそれを読み、内部エラーが出たときだけ
// refetch()（省略時は tf）の新しい textRange から同じ単位を 1 度だけ読み直して、残りもそちらで読む
// （失敗したコレクションは取り直しても失敗し続ける）。opts.units が無ければ最初から新しい textRange を読む。
// opts.step で間引き、opts.limit で読む個数を制限し、opts.until(value) が true を返したらそこで止める。
// reader は読むだけにする（失敗した単位は読み直すため、副作用があると二重になる）。読み直しも失敗したら投げる
function readTextUnits(tf, unit, reader, opts) {
  opts = opts || {};
  var step = (opts.step > 1) ? opts.step : 1;
  var limit = (typeof opts.limit === "number") ? opts.limit : -1;
  function freshUnits(frame) {
    var tr = frame.textRange;
    return (unit === "paragraphs") ? tr.paragraphs : tr.characters;
  }
  var out = [];
  // 空のフレームは段落数が 1 なのに paragraphs[0] が "No such element" を投げる（実機）
  if (unit === "paragraphs" && tf.characters.length === 0) return out;
  var units = opts.units || freshUnits(tf);
  var n = units.length;
  for (var i = 0; i < n; i += step) {
    if (limit >= 0 && out.length >= limit) break;
    var value;
    try {
      value = reader(units[i], i);
    } catch (e) {
      if (!isIllustratorInternalError(e)) throw e;
      units = freshUnits(opts.refetch ? opts.refetch() : tf);
      value = reader(units[i], i);
    }
    out.push(value);
    if (opts.until && opts.until(value)) break;
  }
  return out;
}

// 読めなかった記録。ツールごとに newTextReadLog() で作り、noteTextReadFailure() で積み、markTextReadFailures() で結果に付ける
var TEXT_READ_LOG_MAX_ITEMS = 20;

function newTextReadLog() {
  return { count: 0, items: [] };
}

function noteTextReadFailure(log, item, what, e) {
  log.count++;
  if (log.items.length >= TEXT_READ_LOG_MAX_ITEMS) return;
  var entry = { what: what, message: (e && e.message) ? String(e.message) : String(e) };
  try {
    var u = getItemUUID(item);
    if (u) entry.uuid = u;
  } catch (eU) {}
  try { if (item.name) entry.name = item.name; } catch (eN) {}
  log.items.push(entry);
}

// 記録を結果に付ける（success は変えない）。オブジェクトを作り終えた後の付随的な読み取りの失敗に使う
// （失敗扱いにすると作り直されて二重になりうる）
function attachTextReadFailures(result, log) {
  if (!log || log.count === 0) return result;
  result.textReadFailures = { count: log.count, items: log.items, note: TEXT_READ_FAILURE_NOTE };
  if (log.count > log.items.length) result.textReadFailures.truncated = true;
  return result;
}

// 記録があれば結果を部分失敗（success: false → isError）にする。読めた分の値は残す
function markTextReadFailures(result, log) {
  if (!log || log.count === 0) return result;
  result.success = false;
  return attachTextReadFailures(result, log);
}

// --- 再帰的アイテム走査 ---

// container 配下の全 PageItem に callback を呼ぶ（グループ・複合パス内部・サブレイヤーも辿る）
function iterateAllItems(container, callback) {
  for (var i = 0; i < container.pageItems.length; i++) {
    var item = container.pageItems[i];
    callback(item);
    if (item.typename === "GroupItem") {
      iterateAllItems(item, callback);
    } else if (item.typename === "CompoundPathItem") {
      // Layer.pageItems は複合パス内部を含まないため明示的に辿る
      for (var pi = 0; pi < item.pathItems.length; pi++) {
        callback(item.pathItems[pi]);
      }
    }
  }
  var subLayers = null;
  try { subLayers = container.layers; } catch(e) {}
  if (subLayers && subLayers.length > 0) {
    for (var sl = 0; sl < subLayers.length; sl++) {
      iterateAllItems(subLayers[sl], callback);
    }
  }
}

// container 配下の全 PageItem を配列で返す。変換・削除で構造が変わっても取りこぼさないよう先に固定する
function collectAllItems(container) {
  var list = [];
  iterateAllItems(container, function(item) { list.push(item); });
  return list;
}

// レイヤー（サブレイヤー含む）直下の PageItem だけを配列で返す（親が Layer のもの。doc.pageItems の順）。
// Document.pageItems は再帰的で、グループの子や複合パス内部の PathItem まで含む（issue #52）。
// 親と子を両方拾うと複製が二重になり、間隔の集計ではグループと子の bounds が混ざる
function collectTopLevelPageItems(doc) {
  var list = [];
  var all = doc.pageItems;
  var n = all.length;
  for (var i = 0; i < n; i++) {
    var item = all[i];
    var parentType = "";
    try { parentType = item.parent.typename; } catch(e) {}
    if (parentType === "Layer") list.push(item);
  }
  return list;
}

// 間隔の集計用に PageItem を集める。戻り値は { item, scope } の配列で、scope が同じものどうしだけを比べる。
// トップレベル（親が Layer）のアイテムは、レイヤーが違っても同じ scope にする。レイヤーごとに
// 分けると「文字」「図形」「背景」のようにレイヤーを分けた文書で間隔が一切取れなくなるため
// （#52 の修正で一度そうなった）。グループの子だけを別 scope にすることで、
// 「親と子の bounds を混ぜない」という #52 の目的は保つ。
// 複合パスは 1 つの図形として扱い内部へ降りない。limit 件で打ち切る。
// skipLayerNames（レイヤー名 -> true のオブジェクト）に載っているレイヤーのアイテムは
// 収集前に除外する。呼び出し側で後から捨てると、注釈レイヤーが limit を食い潰して
// 後方のデザイン要素が一件も比較されない文書が出る（スタイルガイド自身の生成物で起きる）
function collectSpacingItems(doc, limit, skipLayerNames) {
  var out = [];
  var TOP_SCOPE = 0;
  var scopes = [null];
  function isSkipped(item) {
    if (!skipLayerNames) return false;
    try { return skipLayerNames[item.layer.name] === true; } catch (eL) { return false; }
  }
  function visit(item, scope) {
    if (out.length >= limit) return;
    // 除外対象は out に積まない（limit を消費させない）。ただしグループの子は見に行く
    if (!isSkipped(item)) out.push({ item: item, scope: scope });
    var tn = "";
    try { tn = item.typename; } catch(e) {}
    if (tn !== "GroupItem") return;
    var childScope = scopes.length;
    scopes.push(item);
    var kids = [];
    try {
      for (var k = 0; k < item.pageItems.length; k++) kids.push(item.pageItems[k]);
    } catch(e) {}
    for (var c = 0; c < kids.length; c++) visit(kids[c], childScope);
  }
  var top = collectTopLevelPageItems(doc);
  for (var i = 0; i < top.length && out.length < limit; i++) {
    visit(top[i], TOP_SCOPE);
  }
  return out;
}

// --- 塗り（fill / stroke）の読み書き対象 ---
// GroupItem・CompoundPathItem の fillColor への代入は子に伝わらず、読み返すと代入値が見えるだけの
// 偽成功になる（実機確認済み）。塗りは末端の PathItem と TextFrame（文字属性）で読み書きする

function isPaintContainer(it) {
  return it.typename === "GroupItem" || it.typename === "CompoundPathItem";
}

// 塗り/線を実際に持つ末端（PathItem / TextFrame）を targets に集める（Layer ならサブレイヤーも）。
// クリッピングパスとガイドは見た目が変わってしまうため対象外。skipped には理由・typename ごとの件数を積む
function collectPaintTargets(container, targets, skipped) {
  if (!skipped) skipped = {};
  var children = (container.typename === "CompoundPathItem") ? container.pathItems : container.pageItems;
  for (var ci = 0; ci < children.length; ci++) {
    var child = children[ci];
    var tn = child.typename;
    if (isPaintContainer(child)) {
      collectPaintTargets(child, targets, skipped);
    } else if (tn === "PathItem") {
      var reason = null;
      try { if (child.guides) reason = "guide"; } catch(eG) {}
      try { if (!reason && child.clipping) reason = "clipping path"; } catch(eC) {}
      if (reason) {
        skipped[reason] = (skipped[reason] || 0) + 1;
      } else {
        targets.push(child);
      }
    } else if (tn === "TextFrame") {
      targets.push(child);
    } else {
      skipped[tn] = (skipped[tn] || 0) + 1;
    }
  }
  if (container.typename === "Layer") {
    var subLayers = null;
    try { subLayers = container.layers; } catch(eL) {}
    if (subLayers) {
      for (var sl = 0; sl < subLayers.length; sl++) collectPaintTargets(subLayers[sl], targets, skipped);
    }
  }
}

// item 自身が末端ならそれだけ、コンテナなら配下の末端を返す（どちらでもなければ空で skipped に数える）
function collectPaintLeaves(item, skipped) {
  if (!skipped) skipped = {};
  var targets = [];
  if (isPaintContainer(item)) {
    collectPaintTargets(item, targets, skipped);
  } else if (item.typename === "PathItem" || item.typename === "TextFrame") {
    targets.push(item);
  } else {
    skipped[item.typename] = (skipped[item.typename] || 0) + 1;
  }
  return targets;
}

// 末端の塗り・線を colorToObject() 形式で読む（TextFrame は全体の文字属性）
function readTargetFill(t) {
  if (t.typename === "TextFrame") {
    return readTextWhole(t, function(tr) { return colorToObject(tr.characterAttributes.fillColor); });
  }
  return t.filled ? colorToObject(t.fillColor) : { type: "none" };
}

function readTargetStroke(t) {
  if (t.typename === "TextFrame") {
    return readTextWhole(t, function(tr) {
      var rca = tr.characterAttributes;
      return { color: colorToObject(rca.strokeColor), width: rca.strokeWeight };
    });
  }
  return { color: t.stroked ? colorToObject(t.strokeColor) : { type: "none" }, width: t.strokeWidth };
}

// skipped（collectPaintTargets の件数）を "2 clipping path, 1 PlacedItem" の形にする。なければ ""
function describeSkippedPaint(skipped) {
  var parts = [];
  for (var sk in skipped) {
    if (skipped.hasOwnProperty(sk)) parts.push(skipped[sk] + " " + sk);
  }
  return parts.join(", ");
}

// コンテナの verifyItem() 結果を、自身の（存在しない）塗りではなく配下の末端の実際の色に置き換える
function verifyPaintContainer(snap, item) {
  delete snap.fill;
  delete snap.stroke;
  var vTargets = [];
  collectPaintTargets(item, vTargets, {});
  var vFills = [];
  var vStrokes = [];
  var unread = 0;
  var unreadMessage = "";
  for (var vi = 0; vi < vTargets.length; vi++) {
    try {
      var vf = readTargetFill(vTargets[vi]);
      var vs = readTargetStroke(vTargets[vi]);
      vFills.push(vf);
      if (vs.color.type !== "none") vStrokes.push(vs.color);
    } catch(eV) {
      unread++;
      if (!unreadMessage) unreadMessage = describeTextReadError(eV);
    }
  }
  snap.descendantCount = vTargets.length;
  snap.descendantFills = summarizeColors(vFills);
  snap.descendantStrokes = summarizeColors(vStrokes);
  // 読めなかった子孫は集計に入っていないことを明示する（黙って件数を減らさない）
  if (unread > 0) {
    snap.descendantsUnread = unread;
    snap.descendantReadError = unreadMessage;
  }
  return snap;
}

// --- 操作結果の検証（Post-Operation Verification） ---

function checkArtboardBounds(item, artboardRect) {
  if (!artboardRect) return null;
  // geometricBounds だと太いストロークが見えていても「completely outside」と誤報するため visibleBounds
  var gb = null; // [left, top, right, bottom]
  try { gb = item.visibleBounds; } catch(e) {}
  if (!gb || gb.length !== 4) gb = item.geometricBounds;
  var abL = artboardRect[0], abT = artboardRect[1], abR = artboardRect[2], abB = artboardRect[3];
  var itemL = gb[0], itemT = gb[1], itemR = gb[2], itemB = gb[3];
  // fully inside
  if (itemL >= abL && itemR <= abR && itemT <= abT && itemB >= abB) return null;
  // fully outside
  if (itemR <= abL || itemL >= abR || itemB >= abT || itemT <= abB) {
    return "WARNING: This object is completely outside the artboard. It will not be visible in the final output. Check your coordinates — in artboard-web mode, (0,0) is the top-left of the artboard and Y increases downward.";
  }
  // partially outside
  return "WARNING: This object extends beyond the artboard edges. Parts of it may be clipped in the final output.";
}

// 親 GroupItem の hidden と Layer.visible も Document まで遡って判定する
function isItemEffectivelyVisible(item) {
  try { if (item.hidden === true) return false; } catch(e) {}
  var obj = null;
  try { obj = item.parent; } catch(e) {}
  var depth = 0;
  while (obj && depth < 100) {
    var tn = "";
    try { tn = obj.typename; } catch(e) { break; }
    if (tn === "Document") break;
    if (tn === "Layer") {
      try { if (obj.visible === false) return false; } catch(e) {}
    } else {
      try { if (obj.hidden === true) return false; } catch(e) {}
    }
    try { obj = obj.parent; } catch(e) { break; }
    depth++;
  }
  return true;
}

// 対象自身・親グループ・レイヤーのいずれかがロックされていれば true
function isItemEffectivelyLocked(item) {
  var obj = item;
  var depth = 0;
  while (obj && depth < 100) {
    var tn = "";
    try { tn = obj.typename; } catch(e) { break; }
    if (tn === "Document") break;
    try { if (obj.locked === true) return true; } catch(e) {}
    try { obj = obj.parent; } catch(e) { break; }
    depth++;
  }
  return false;
}

function verifyItem(item, coordSystem, artboardRect) {
  var snap = {
    name: item.name || "",
    type: getItemType(item),
    bounds: getBounds(item, coordSystem, artboardRect)
  };

  if (item.typename === "TextFrame") {
    snap.contents = item.contents;
    snap.textKind = getTextKind(item);
    // 空のフレームは文字属性を読むと例外になる（読むものが無い）。それ以外で読めなければ textReadError に残し、
    // 値を省いたまま黙って返さない（呼び出し側で文字属性が目的のツールは失敗にする）
    if (snap.contents !== "") {
      try {
        var tv = readTextWhole(item, function(tr) {
          var ca = tr.characterAttributes;
          // TextFrame 自体は塗りを持たないため文字の塗りを報告する（混在時は先頭文字）
          var tfFill = ca.fillColor;
          if (tfFill === void 0 || tfFill === null) tfFill = tr.characters[0].characterAttributes.fillColor;
          return { fontSize: ca.size, tracking: ca.tracking, fill: colorToObject(tfFill) };
        });
        snap.fontSize = tv.fontSize;
        snap.tracking = tv.tracking;
        snap.fill = tv.fill;
      } catch (eAttr) {
        snap.textReadError = describeTextReadError(eAttr);
      }
    }
  } else {
    try {
      if (item.filled) {
        snap.fill = colorToObject(item.fillColor);
      } else {
        snap.fill = { type: "none" };
      }
    } catch(e) {}
  }

  try {
    if (item.stroked) {
      snap.stroke = { color: colorToObject(item.strokeColor), width: item.strokeWidth };
      if (item.strokeDashes && item.strokeDashes.length > 0) snap.stroke.dash = item.strokeDashes;
    }
  } catch(e) {}

  snap.layer = getParentLayerName(item);
  snap.visible = isItemEffectivelyVisible(item);

  var boundsWarning = checkArtboardBounds(item, artboardRect);
  if (boundsWarning) snap.warning = boundsWarning;

  return snap;
}

// coordinate_system を引数に取らないツール用の verifyItem。
// 座標系を渡さないと getBounds がドキュメント座標の Y 反転で返り、artboardRelative: false と
// 「オブジェクトの中心がどのアートボードにも載っていない」という事実と違う注記が付き、
// さらに artboardRect が無いためアートボード外のはみ出し警告も出なくなる。
// スキーマの既定と同じ artboard-web で、アクティブアートボード基準に揃える
function verifyItemDefault(item) {
  // アイテムが載っているアートボードで検証する。アクティブアートボードで比べると、
  // 別のアートボード上にある正常なオブジェクトを「どのアートボードにも載っていない」と
  // 誤報する（AB0 がアクティブなまま AB1 のオブジェクトを動かした場合など）
  var abRect = null;
  try {
    var abIdx = getArtboardIndexForItem(item);
    if (abIdx >= 0) abRect = getArtboardRectByIndex(abIdx);
  } catch (eIdx) {}
  // どのアートボードにも載っていない場合はアクティブアートボード基準で報告する
  // （「アートボードの外」という警告はこのときだけ正しい）
  if (!abRect) {
    try { abRect = getActiveArtboardRect(); } catch (eAb) {}
  }
  // アートボードが取れない文書では従来どおりドキュメント座標で返す（検証自体を壊さない）
  if (!abRect) return verifyItem(item);
  return verifyItem(item, "artboard-web", abRect);
}

// アートボード上（中心座標で判定）の名前付きアイテム一覧。アートボード操作・バッチ操作の検証用。
// doc.pageItems は再帰的に子孫を含む（#52）ため、グループとその子の両方が並ぶ。
// 子も検証には要る（CSV 差し込みでテキストの中身を確かめるのはこれ）ので列挙は維持し、
// itemCount は「名前付きで、かつ親が Layer のアイテム」だけを数える。入れ子のものには
// nested: true を付け、グループと子を合算した数を独立オブジェクト数と誤読させない。
// 名前のないアイテムは従来どおり列挙も計数もしない（無名グループの中の名前付きテキストだけが
// ある場合は itemCount 0 / nestedCount 1 になる）ので、総オブジェクト数ではない
function verifyArtboardContents(artboardIndex) {
  var doc = app.activeDocument;
  var ab = doc.artboards[artboardIndex];
  var abRect = ab.artboardRect;
  var items = [];
  var topLevelCount = 0;

  for (var i = 0; i < doc.pageItems.length; i++) {
    var item = doc.pageItems[i];
    var gb = item.geometricBounds;
    var cx = (gb[0] + gb[2]) / 2;
    var cy = (gb[1] + gb[3]) / 2;
    if (cx >= abRect[0] && cx <= abRect[2] && cy <= abRect[1] && cy >= abRect[3]) {
      if (item.name && item.name !== "") {
        var entry = { name: item.name, type: getItemType(item) };
        var isTopLevel = false;
        try { isTopLevel = (item.parent && item.parent.typename === "Layer"); } catch(eP) {}
        if (isTopLevel) topLevelCount++;
        else entry.nested = true;
        if (item.typename === "TextFrame") {
          entry.contents = item.contents;
        }
        items.push(entry);
      }
    }
  }

  return {
    artboard: ab.name,
    index: artboardIndex,
    itemCount: topLevelCount,
    nestedCount: items.length - topLevelCount,
    items: items
  };
}
