import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { executeJsx, TIMEOUT_HEAVY } from '../../executor/jsx-runner.js';
import { formatToolResult } from '../tool-executor.js';
import { ARTBOARD_COPY_JSX, WRITE_ANNOTATIONS } from './shared.js';
import { checkAbsoluteOutputPath, resolveOutputPath } from '../../utils/output-path.js';

/**
 * replace_artboard — extract_artboard で切り出して編集したファイルを、元の文書のアートボードへ戻す
 *
 * 元のファイルには保存しない。必ず新しいファイルへ別名保存し、既存ファイルは置き換えない。
 * ほかのアートボードに見えるものは変えない: またがるオブジェクトが新旧どちらかにあれば、何もせずに断る。
 * 変更を始めた後で失敗したら、文書を保存せずに閉じて元のファイルを開き直す。
 */
const jsxCode = `
${ARTBOARD_COPY_JSX}
function raCountItems(layer) {
  var n = layer.pageItems.length;
  for (var i = 0; i < layer.layers.length; i++) n += raCountItems(layer.layers[i]);
  return n;
}

function raCountNode(node) {
  var n = node.items.length;
  for (var i = 0; i < node.children.length; i++) n += raCountNode(node.children[i]);
  return n;
}

function raCollect(doc, rect, others) {
  var stats = { count: 0, shared: 0, sharedNames: [], mixed: [] };
  var nodes = [];
  var total = 0;
  for (var l = 0; l < doc.layers.length; l++) {
    var node = xaCollect(doc.layers[l], rect, others, stats);
    if (node) nodes.push(node);
    total += raCountItems(doc.layers[l]);
  }
  return { nodes: nodes, stats: stats, outside: total - stats.count };
}

// ロック・非表示のレイヤーは変更できないので、いったん解除して元の状態を覚えておく
function raOpenLayer(layer, undo) {
  undo.push({ layer: layer, visible: layer.visible, locked: layer.locked });
  if (!layer.visible) layer.visible = true;
  if (layer.locked) layer.locked = false;
}

function raOpenAll(node, undo) {
  raOpenLayer(node.layer, undo);
  for (var i = 0; i < node.children.length; i++) raOpenAll(node.children[i], undo);
}

function raRemoveItems(node) {
  for (var i = node.items.length - 1; i >= 0; i--) {
    var item = node.items[i];
    if (item.locked) item.locked = false;
    if (item.hidden) item.hidden = false;
    item.remove();
  }
  for (var c = 0; c < node.children.length; c++) raRemoveItems(node.children[c]);
}

function raIndexOf(layers, layer) {
  for (var i = 0; i < layers.length; i++) if (layers[i] == layer) return i;
  return -1;
}

// nodes（編集後のレイヤー）を parent の中へ入れる。old はこのアートボードの中身が入っていたレイヤー
function raMerge(nodes, old, parent, dx, dy, undo) {
  var prev = null;
  // どちらも 1 枚なら、名前が違っても同じレイヤーとみなす（元の名前を残す）
  var single = nodes.length === 1 && old.length === 1;
  for (var i = 0; i < nodes.length; i++) {
    var node = nodes[i];
    var match = null;
    for (var o = 0; o < old.length && !match; o++) {
      if (!old[o].used && (single || old[o].layer.name === node.layer.name)) match = old[o];
    }
    var layer;
    if (match) {
      match.used = true;
      layer = match.layer;
      if (prev && raIndexOf(parent.layers, layer) < raIndexOf(parent.layers, prev)) {
        if (!match.exclusive) throw new Error("the layer order was changed, and layer '" + layer.name + "' also holds other artboards");
        layer.move(prev, ElementPlacement.PLACEAFTER);
      }
    } else {
      layer = parent.layers.add();
      layer.name = node.layer.name;
      if (prev) layer.move(prev, ElementPlacement.PLACEAFTER);
      else if (old.length > 0) layer.move(old[0].layer, ElementPlacement.PLACEBEFORE);
    }
    if (!match || match.exclusive) {
      xaCopyLayerStyle(node.layer, layer);
      // 表示・ロックは最後に戻すときに、編集後の状態にする
      undo.push({ layer: layer, visible: node.layer.visible, locked: node.layer.locked });
    }
    raMerge(node.children, match ? match.children : [], layer, dx, dy, undo);
    for (var k = 0; k < node.items.length; k++) xaCopyItem(node.items[k], layer, dx, dy);
    prev = layer;
  }
}

function raMarkExclusive(nodes) {
  for (var i = 0; i < nodes.length; i++) {
    nodes[i].exclusive = raCountItems(nodes[i].layer) === raCountNode(nodes[i]);
    raMarkExclusive(nodes[i].children);
  }
}

// 編集後に無くなったレイヤーを、空になっていれば消す
function raDropEmpty(nodes, undo) {
  for (var i = 0; i < nodes.length; i++) {
    raDropEmpty(nodes[i].children, undo);
    var layer = nodes[i].layer;
    if (!nodes[i].used && layer.pageItems.length === 0 && layer.layers.length === 0) {
      for (var u = undo.length - 1; u >= 0; u--) if (undo[u].layer == layer) undo.splice(u, 1);
      layer.remove();
    }
  }
}

function raRects(doc, skip, dx, dy) {
  var list = [];
  for (var a = 0; a < doc.artboards.length; a++) {
    if (a === skip) continue;
    var r = doc.artboards[a].artboardRect;
    list.push([r[0] - dx, r[1] - dy, r[2] - dx, r[3] - dy]);
  }
  return list;
}

function raFindArtboard(doc, name) {
  var found = [];
  for (var a = 0; a < doc.artboards.length; a++) if (doc.artboards[a].name === name) found.push(a);
  return found;
}

function raDefaultFile(file) {
  var base = file.fsName.replace(/\\.[^.\\\\\\/]+$/, "");
  var next = new File(base + "_2.ai");
  for (var n = 3; next.exists; n++) next = new File(base + "_" + n + ".ai");
  return next;
}

// 変更前にすべて確かめる。問題があれば文字列を投げる
function raPlan(doc, spec, taken, opened) {
  var file = new File(spec.source_path);
  if (!file.exists) throw "File not found: " + spec.source_path + ".";
  var label = "'" + decodeURI(file.name) + "'";
  var edited = xaFindOpen(file);
  if (edited == doc) throw label + " is the document being updated.";
  if (edited && !edited.saved) throw label + " is open with unsaved changes. Save it first.";
  if (!edited) {
    edited = app.open(file);
    opened.push(edited);
  }
  if (edited.artboards.length !== 1) throw label + " has " + edited.artboards.length + " artboards; it must have exactly one.";
  if (edited.documentColorSpace !== doc.documentColorSpace) throw label + " uses a different color mode (RGB / CMYK) from the document.";

  var name = edited.artboards[0].name;
  var idx = spec.artboard_index;
  if (typeof idx !== "number") {
    var found = raFindArtboard(doc, name);
    if (found.length !== 1) throw (found.length === 0 ? "No artboard is" : found.length + " artboards are") + " named '" + name + "' (the name in " + label + "). Give artboard_index.";
    idx = found[0];
  }
  if (idx >= doc.artboards.length) throw "Artboard index " + idx + " does not exist. This document has " + doc.artboards.length + " artboard(s), numbered from 0.";
  if (taken[idx]) throw "Artboard " + idx + " is listed twice.";
  taken[idx] = true;

  var to = doc.artboards[idx].artboardRect;
  var from = edited.artboards[0].artboardRect;
  if (Math.abs((to[2] - to[0]) - (from[2] - from[0])) > 0.5 || Math.abs((to[1] - to[3]) - (from[1] - from[3])) > 0.5) {
    throw label + " has a different artboard size from artboard " + idx + " ('" + doc.artboards[idx].name + "').";
  }
  var dx = to[0] - from[0];
  var dy = to[1] - from[1];
  var fresh = raCollect(edited, from, raRects(doc, idx, dx, dy));
  if (fresh.stats.count === 0) throw label + " is empty.";
  if (fresh.stats.shared > 0) throw "In " + label + ", these would reach onto another artboard: " + fresh.stats.sharedNames.join(", ") + ".";
  var old = raCollect(doc, to, raRects(doc, idx, 0, 0));
  if (old.stats.shared > 0) throw "On artboard " + idx + ", these also reach onto another artboard, so replacing them would change it: " + old.stats.sharedNames.join(", ") + ".";
  return { idx: idx, name: doc.artboards[idx].name, editedName: name, file: file, label: label, dx: dx, dy: dy, to: to, fresh: fresh, old: old };
}

var preflight = preflightChecks();
if (preflight) {
  writeResultFile(RESULT_PATH, preflight);
} else {
  var doc = app.activeDocument;
  var original = null;
  var opened = [];
  var changing = false;
  var closeOpened = function() {
    for (var c = 0; c < opened.length; c++) { try { opened[c].close(SaveOptions.DONOTSAVECHANGES); } catch(e) {} }
    opened = [];
  };
  try {
    var params = readParamsFile(PARAMS_PATH);
    try { if (doc.fullName.exists) original = new File(doc.fullName.fsName); } catch(e) {}
    if (!original) throw "The active document was never saved. Save it first.";
    if (!doc.saved) throw "The active document '" + doc.name + "' has unsaved changes (exporting can also mark it as changed). Save it, or close it without saving and open it again.";
    var target = params.output_path ? new File(params.output_path) : raDefaultFile(original);
    if (!target.parent.exists) throw "Output directory does not exist: " + target.parent.fsName + ".";
    if (target.exists) throw "File already exists: " + target.fsName + ". Choose a new path; this tool never replaces a file.";

    var plans = [];
    var taken = {};
    for (var s = 0; s < params.replacements.length; s++) plans.push(raPlan(doc, params.replacements[s], taken, opened));

    app.activeDocument = doc;
    changing = true;
    var report = [];
    var warnings = [];
    for (var p = 0; p < plans.length; p++) {
      var plan = plans[p];
      var undo = [];
      raMarkExclusive(plan.old.nodes);
      for (var v = 0; v < plan.old.nodes.length; v++) raOpenAll(plan.old.nodes[v], undo);
      raRemoveItems({ items: [], children: plan.old.nodes });
      raMerge(plan.fresh.nodes, plan.old.nodes, doc, plan.dx, plan.dy, undo);
      raDropEmpty(plan.old.nodes, undo);
      // 子レイヤーから順に戻す。同じレイヤーが 2 度あれば、後から積んだ（編集後の）状態だけを使う
      var restored = [];
      for (var u = undo.length - 1; u >= 0; u--) {
        if (raIndexOf(restored, undo[u].layer) >= 0) continue;
        restored.push(undo[u].layer);
        undo[u].layer.visible = undo[u].visible;
        undo[u].layer.locked = undo[u].locked;
      }
      var now = raCollect(doc, plan.to, raRects(doc, plan.idx, 0, 0));
      if (now.stats.count !== plan.fresh.stats.count || now.stats.shared > 0) {
        throw new Error("artboard " + plan.idx + " has " + now.stats.count + " objects after replacing, expected " + plan.fresh.stats.count);
      }
      report.push({ index: plan.idx, name: plan.name, source: plan.file.fsName, removed: plan.old.stats.count, added: plan.fresh.stats.count });
      if (plan.editedName !== plan.name) warnings.push(plan.label + " has the artboard name '" + plan.editedName + "', but it replaced '" + plan.name + "'. Check that this is the right artboard.");
      if (plan.fresh.outside > 0) warnings.push(plan.fresh.outside + " object(s) outside the artboard in " + plan.label + " were not copied.");
      if (plan.fresh.stats.mixed.length > 0) warnings.push("Layers holding both objects and sublayers may stack in a different order; check: " + plan.fresh.stats.mixed.join(", "));
    }

    var options = new IllustratorSaveOptions();
    options.pdfCompatible = true;
    options.embedICCProfile = true;
    doc.saveAs(target, options);
    if (!target.exists) throw new Error("Illustrator did not write the file");
    changing = false;
    closeOpened();
    app.activeDocument = doc;
    var result = { success: true, path: target.fsName, original: original.fsName, activeDocument: doc.name, replaced: report };
    if (warnings.length > 0) result.warnings = warnings;
    writeResultFile(RESULT_PATH, result);
  } catch (e) {
    closeOpened();
    var message = (typeof e === "string") ? e + " Nothing was changed." : "replace_artboard failed: " + e.message + ".";
    if (changing) {
      try {
        doc.close(SaveOptions.DONOTSAVECHANGES);
        app.open(original);
        message += " The original file was not changed and has been opened again.";
      } catch (e2) {
        message += " The original file on disk was not changed, but it could not be reopened: " + e2.message;
      }
    } else {
      try { app.activeDocument = doc; } catch(e3) {}
      if (typeof e !== "string") message += " Nothing was changed.";
    }
    writeResultFile(RESULT_PATH, { error: true, message: message, line: e.line });
  }
}
`;

/** 巨大な文書では保存だけで数分かかる */
const REPLACE_TIMEOUT = Math.max(TIMEOUT_HEAVY, 600_000);

export function register(server: McpServer): void {
  server.registerTool(
    'replace_artboard',
    {
      title: 'Replace Artboard',
      description:
        'Put edited single-artboard .ai files (from extract_artboard) back into the active document, replacing what is on those artboards, and save the result as a NEW .ai file. The original file is never written to, and no existing file is replaced. Afterwards the new version is the open document. Other artboards are not changed: if an old or new object reaches onto another artboard, nothing is done and an error names it. Give several files in one call when possible, because saving a large document is slow. Requires the active document and the edited files to be saved.',
      inputSchema: {
        replacements: z
          .array(
            z.object({
              source_path: z.string().describe('Absolute path of the edited .ai file. It must have exactly one artboard, the same size as the one it replaces'),
              artboard_index: z
                .number()
                .int()
                .min(0)
                .optional()
                .describe('Artboard to replace (0-based). If omitted, the artboard with the same name as the one in the file is used'),
            }),
          )
          .min(1)
          .describe('Artboards to replace'),
        output_path: z
          .string()
          .optional()
          .describe('Absolute path of the new .ai file (.ai is added if missing). Must not exist. If omitted, <document name>_2.ai (or the next free number) next to the original'),
      },
      annotations: WRITE_ANNOTATIONS,
    },
    async (params) => {
      const resolved = { ...params, replacements: params.replacements.map((r) => ({ ...r })) };
      for (const r of resolved.replacements) {
        const pathError = checkAbsoluteOutputPath(r.source_path, 'source_path');
        if (pathError) return formatToolResult({ error: true, message: pathError });
        r.source_path = resolveOutputPath(r.source_path);
      }
      if (resolved.output_path !== undefined) {
        const pathError = checkAbsoluteOutputPath(resolved.output_path, 'output_path');
        if (pathError) return formatToolResult({ error: true, message: pathError });
        if (!/\.ai$/i.test(resolved.output_path)) resolved.output_path += '.ai';
        resolved.output_path = resolveOutputPath(resolved.output_path);
      }
      const result = await executeJsx(jsxCode, resolved, { timeout: REPLACE_TIMEOUT });
      return formatToolResult(result);
    },
  );
}
