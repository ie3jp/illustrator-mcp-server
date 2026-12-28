import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { executeJsxHeavy } from '../../executor/jsx-runner.js';
import { formatToolResult } from '../tool-executor.js';
import { READ_ANNOTATIONS, coerceBoolean } from '../modify/shared.js';

/**
 * check_text_fit — 文字あふれ・アートボードや背景図形からのはみ出しの検出
 *
 * JSX API:
 *   TextFrameItem.lines / TextFrameItem.createOutline()
 *
 * - あふれを直接返す API はない。lines は表示中の行だけを返すので、contents の文字数と比べる。
 *   行の characters は改行を含まないことがあるため、空白以外の文字だけを数える
 * - フレームの bounds は行送りを含み字形より大きいので、怪しいものだけ一時ドキュメントで
 *   アウトライン化して字形の範囲を測る（元の文書は変更しない）
 */
const jsxCode = `
function tfInkCount(s) { return String(s).replace(/[\\s\\u0003]/g, "").length; }

function tfVisibleCount(tf) {
  var n = 0;
  for (var i = 0; i < tf.lines.length; i++) n += tfInkCount(tf.lines[i].contents);
  return n;
}

// box の外に出ている量（辺ごと、pt）。出ていなければ null
function tfOver(ink, box, slack) {
  var d = { left: box[0] - ink[0], top: ink[1] - box[1], right: ink[2] - box[2], bottom: box[3] - ink[3] };
  var out = null;
  for (var k in d) {
    if (d[k] > slack) { if (!out) out = {}; out[k] = Math.round(d[k] * 10) / 10; }
  }
  return out;
}

function tfIsPanel(it) {
  var tn = it.typename;
  if (tn === "RasterItem" || tn === "PlacedItem") return true;
  var p = tn === "PathItem" ? it : (tn === "CompoundPathItem" && it.pathItems.length > 0 ? it.pathItems[0] : null);
  return !!p && p.filled === true && p.clipping !== true && p.guides !== true;
}

// 文字の中心を含み、文字を載せる大きさがある、いちばん手前の背面図形
function tfPanelBehind(ink, order, panels) {
  var cx = (ink[0] + ink[2]) / 2, cy = (ink[1] + ink[3]) / 2, w = ink[2] - ink[0], h = ink[1] - ink[3];
  for (var i = 0; i < panels.length; i++) {
    var b = panels[i].b;
    if (panels[i].order < order) continue;
    if (cx < b[0] || cx > b[2] || cy > b[1] || cy < b[3]) continue;
    if (b[2] - b[0] < w * 0.5 || b[1] - b[3] < h * 0.6) continue;
    return panels[i];
  }
  return null;
}

// 中心がアートボードの外に出た文字も、重なっているアートボードのはみ出しとして扱う
function tfArtboard(tf) {
  var ab = getArtboardIndexForItem(tf);
  if (ab >= 0) return ab;
  var b = tf.geometricBounds;
  for (var i = 0; i < app.activeDocument.artboards.length; i++) {
    var r = getArtboardRectByIndex(i);
    if (b[2] > r[0] && b[0] < r[2] && b[1] > r[3] && b[3] < r[1]) return i;
  }
  return -1;
}

function tfClipBox(tf) {
  var g = tf.parent;
  while (g && g.typename === "GroupItem") {
    if (g.clipped) {
      for (var i = 0; i < g.pageItems.length; i++) {
        var it = g.pageItems[i];
        var p = it.typename === "PathItem" ? it : (it.typename === "CompoundPathItem" && it.pathItems.length > 0 ? it.pathItems[0] : null);
        if (p && p.clipping) return it.geometricBounds;
      }
    }
    g = g.parent;
  }
  return null;
}

function tfProblems(rec, ink, margin, tol, checkShapes, panels) {
  var out = [];
  var r = rec.ab >= 0 ? getArtboardRectByIndex(rec.ab) : null;
  if (r) {
    var o = tfOver(ink, [r[0] + margin, r[1] - margin, r[2] - margin, r[3] + margin], tol);
    if (o) out.push({ type: margin > 0 ? "near_artboard_edge" : "outside_artboard", overBy: o });
  }
  if (rec.clip) {
    var c = tfOver(ink, rec.clip, tol);
    if (c) out.push({ type: "cut_by_clipping_mask", overBy: c });
  }
  if (checkShapes) {
    var p = tfPanelBehind(ink, rec.order, panels);
    if (p) {
      var s = tfOver(ink, p.b, tol);
      if (s) out.push({ type: "outside_shape", overBy: s, shape: p.item });
    }
  }
  return out;
}

var preflight = preflightChecks();
if (preflight) {
  writeResultFile(RESULT_PATH, preflight);
} else {
  var tmpDoc = null;
  var doc = app.activeDocument;
  try {
    var params = readParamsFile(PARAMS_PATH);
    var only = typeof params.artboard_index === "number" ? params.artboard_index : null;
    if (only !== null && only >= doc.artboards.length) {
      writeResultFile(RESULT_PATH, { error: true, message: "Artboard index " + only + " is out of range (0-" + (doc.artboards.length - 1) + ")" });
    } else {
      var readLog = newTextReadLog();
      var frames = [], panels = [];
      // pageItems は手前から奥の順
      var all = doc.pageItems;
      for (var i = 0; i < all.length; i++) {
        var it = all[i];
        var isText = it.typename === "TextFrame";
        if (!isText && !(params.check_shapes && tfIsPanel(it))) continue;
        if (!isItemEffectivelyVisible(it)) continue;
        if (!isText) { panels.push({ order: i, b: it.geometricBounds, item: it }); continue; }
        try {
          if (tfInkCount(it.contents) === 0) continue;
          var ab = tfArtboard(it);
          if (only !== null && ab !== only) continue;
          frames.push({ tf: it, order: i, ab: ab, clip: tfClipBox(it), b: it.geometricBounds });
        } catch (eF) { noteTextReadFailure(readLog, it, "contents", eF); }
      }

      var issues = [];
      var measured = 0;
      for (var f = 0; f < frames.length; f++) {
        var rec = frames[f];
        try {
          var found = [];
          var hidden = tfInkCount(rec.tf.contents) - tfVisibleCount(rec.tf);
          // 連結テキストは、続きを受け取る最後のフレームだけがあふれる
          if (hidden > 0) found.push({ type: "text_cut_off", hiddenCharacters: hidden });

          var b = rec.b;
          var pad = Math.min((b[1] - b[3]) * 0.25, 40);
          var wide = [b[0] - pad, b[1] + pad, b[2] + pad, b[3] - pad];
          if (tfProblems(rec, wide, params.margin, params.tolerance, params.check_shapes, panels).length > 0) {
            if (!tmpDoc) {
              tmpDoc = app.documents.add(doc.documentColorSpace, 200, 200);
            }
            var copy = rec.tf.duplicate(tmpDoc.layers[0], ElementPlacement.PLACEATEND);
            copy.locked = false;
            var c0 = copy.geometricBounds;
            var ol = copy.createOutline();
            var o0 = ol.geometricBounds;
            ol.remove();
            measured++;
            var ink = [b[0] + o0[0] - c0[0], b[1] + o0[1] - c0[1], b[2] + o0[2] - c0[2], b[3] + o0[3] - c0[3]];
            found = found.concat(tfProblems(rec, ink, params.margin, params.tolerance, params.check_shapes, panels));
          }
          if (found.length > 0) {
            for (var q = 0; q < found.length; q++) {
              if (found[q].shape) {
                var sh = found[q].shape;
                found[q].shapeUuid = ensureUUID(sh);
                found[q].shapeName = sh.name || sh.typename;
                delete found[q].shape;
              }
            }
            issues.push({
              uuid: ensureUUID(rec.tf),
              contents: rec.tf.contents.length > 100 ? rec.tf.contents.substring(0, 100) + "..." : rec.tf.contents,
              layerName: getParentLayerName(rec.tf),
              artboardIndex: rec.ab,
              problems: found
            });
          }
        } catch (eM) { noteTextReadFailure(readLog, rec.tf, "fit", eM); }
      }
      writeResultFile(RESULT_PATH, markTextReadFailures({
        success: true,
        checkedCount: frames.length,
        issueCount: issues.length,
        issues: issues
      }, readLog));
    }
  } catch (e) {
    writeResultFile(RESULT_PATH, { error: true, message: "check_text_fit failed: " + e.message, line: e.line });
  } finally {
    if (tmpDoc) {
      try { tmpDoc.close(SaveOptions.DONOTSAVECHANGES); } catch (eC) {}
      try { app.activeDocument = doc; } catch (eA) {}
    }
  }
}
`;

export function register(server: McpServer): void {
  server.registerTool(
    'check_text_fit',
    {
      title: 'Check Text Fit',
      description:
        'Find text that does not fit: characters cut off in area text or path text (including everything after a line break on a path), letters outside the artboard or cut by a clipping mask, and letters sticking out of the shape or image behind them. Letters are measured by their real outlines, not the text frame. Shapes are compared by their bounding box, so text near the rim of an ellipse, or on a ribbon painted inside a larger image, is not detected. Effects such as warps are not taken into account. Hidden text is skipped. Artwork is not changed.',
      inputSchema: {
        artboard_index: z.number().int().min(0).optional().describe('Check only this artboard (0-based). Omit for the whole document; pass it for documents with many artboards.'),
        margin: z.number().min(0).max(10000).optional().default(0).describe('Also report text closer than this to the artboard edge, in pt'),
        tolerance: z.number().min(0).max(1000).optional().default(1).describe('Ignore overhangs up to this size, in pt'),
        check_shapes: coerceBoolean.optional().default(true).describe('Compare text with the filled shape or image directly behind it'),
      },
      annotations: READ_ANNOTATIONS,
    },
    async (params) => formatToolResult(await executeJsxHeavy(jsxCode, params)),
  );
}
