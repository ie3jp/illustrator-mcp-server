import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { executeJsxHeavy } from '../../executor/jsx-runner.js';
import { formatToolResult } from '../tool-executor.js';
import { DESTRUCTIVE_ANNOTATIONS, coerceBoolean } from './shared.js';

/**
 * pathfinder — パスファインダー（合体・前面で型抜き・交差・中マド）
 *
 * JSX API:
 *   Application.executeMenuCommand("Live Pathfinder Add" など / "expandStyle") → void
 *   PageItem.duplicate(relativeObject, insertionLocation) → PageItem
 *
 * 実機（2026 / 30.8.3・macOS）で確かめたこと:
 * - 選択したグループに Live Pathfinder を掛けて expandStyle すると結果のパスになる。背面のままでも動く
 * - LiveEffect XML の "Adobe Pathfinder" は図形が消えることがあるので使わない
 * - 計算できない場合（重ならない交差、完全に覆われた型抜き）は例外にならず、元の図形がそのまま残る。
 *   結果のパスは note を失うので、複製に付けた目印が残っていれば「効かなかった」と判定できる
 * - 影などの効果が付いた図形は expandStyle で画像（RasterItem）になる
 *
 * 元のオブジェクトは複製で計算が成功するまで触らない。失敗時は作業用グループを消すだけでよい
 */
const jsxCode = `
var PF_MARK = "illustrator-mcp-pathfinder-source";
var PF_COMMANDS = {
  unite: "Live Pathfinder Add",
  subtract: "Live Pathfinder Subtract",
  intersect: "Live Pathfinder Intersect",
  exclude: "Live Pathfinder Exclude"
};

function pfHidden(item) {
  var obj = item;
  for (var depth = 0; obj && depth < 100; depth++) {
    var tn = "";
    try { tn = obj.typename; } catch(e) { break; }
    if (tn === "Document") break;
    if (tn === "Layer" ? obj.visible === false : obj.hidden === true) return true;
    try { obj = obj.parent; } catch(e2) { break; }
  }
  return false;
}

function pfIsClip(item) {
  if (item.typename === "PathItem") return item.clipping === true;
  if (item.typename === "CompoundPathItem") return item.pathItems.length > 0 && item.pathItems[0].clipping === true;
  return false;
}

function pfUnsupported(item) {
  var t = item.typename;
  if (t === "PathItem" || t === "CompoundPathItem" || t === "TextFrame") return "";
  if (t !== "GroupItem") return t;
  if (item.clipped === true) return "clipping group";
  if (item.pageItems.length === 0) return "empty group";
  for (var i = 0; i < item.pageItems.length; i++) {
    var inner = pfUnsupported(item.pageItems[i]);
    if (inner) return "group containing " + inner;
  }
  return "";
}

// [left, top, right, bottom]、y は上向き
function pfOverlap(a, b) {
  return a[0] < b[2] && b[0] < a[2] && a[3] < b[1] && b[3] < a[1];
}

function pfValidate(items, uuids, operation) {
  var i, k;
  for (i = 0; i < items.length; i++) {
    for (k = i + 1; k < items.length; k++) {
      if (items[i] == items[k]) return { error: true, message: "The same object is listed more than once (" + uuids[i] + "). Nothing was changed." };
    }
  }
  var blocked = [], unsupported = [], elsewhere = [];
  for (i = 0; i < items.length; i++) {
    if (isItemEffectivelyLocked(items[i]) || pfHidden(items[i])) blocked.push(uuids[i]);
    var why = pfIsClip(items[i]) ? "clipping path" : pfUnsupported(items[i]);
    if (why) unsupported.push({ uuid: uuids[i], type: why });
    if (!(items[i].parent == items[0].parent)) elsewhere.push(uuids[i]);
  }
  if (blocked.length > 0) return { error: true, message: "Some objects are locked or hidden. Nothing was changed.", blocked: blocked };
  if (unsupported.length > 0) return { error: true, message: "Only paths, compound paths, text, and groups of these can be combined. Nothing was changed.", unsupported: unsupported };
  if (elsewhere.length > 0) return { error: true, message: "All objects must be in the same layer or group. Use move_to_layer or ungroup_objects first. Nothing was changed.", differentParents: elsewhere };

  if (operation === "intersect") {
    for (i = 0; i < items.length; i++) {
      for (k = i + 1; k < items.length; k++) {
        if (!pfOverlap(items[i].geometricBounds, items[k].geometricBounds)) {
          return { error: true, message: "These objects do not overlap, so there is no shared area. Nothing was changed.", notOverlapping: [uuids[i], uuids[k]] };
        }
      }
    }
  }
  if (operation === "subtract") {
    var hits = false;
    for (i = 1; i < items.length; i++) {
      if (pfOverlap(items[0].geometricBounds, items[i].geometricBounds)) hits = true;
    }
    if (!hits) return { error: true, message: "None of the cutting objects overlaps the first object, so there is nothing to cut. Nothing was changed." };
  }
  return null;
}

// 目印（計算されずに残った図形）と画像を数える
function pfScan(item, found) {
  var note = "";
  try { note = item.note || ""; } catch(e) {}
  if (note === PF_MARK) found.marked++;
  if (item.typename === "RasterItem") found.rasters++;
  if (item.typename === "GroupItem") {
    for (var i = 0; i < item.pageItems.length; i++) pfScan(item.pageItems[i], found);
  } else if (item.typename === "PathItem" || item.typename === "CompoundPathItem") {
    found.paths++;
  }
  return found;
}

function pfRestoreSelection(doc, saved) {
  try {
    doc.selection = null;
    for (var i = 0; i < saved.length; i++) {
      try { saved[i].selected = true; } catch(e) {}
    }
  } catch(e2) {}
}

var preflight = preflightChecks();
if (preflight) {
  writeResultFile(RESULT_PATH, preflight);
} else {
  var work = null;
  var doc = null;
  var savedSelection = [];
  var originalsTouched = false;
  try {
    var params = readParamsFile(PARAMS_PATH);
    doc = app.activeDocument;
    var uuids = params.uuids;
    var items = [];
    var notFound = [];
    for (var i = 0; i < uuids.length; i++) {
      var it = findItemByUUID(uuids[i]);
      if (it) items.push(it);
      else notFound.push(uuids[i]);
    }
    var invalid = notFound.length > 0
      ? { error: true, message: "Objects not found for " + notFound.length + " of " + uuids.length + " UUIDs. Nothing was changed.", notFound: notFound }
      : pfValidate(items, uuids, params.operation);

    if (invalid) {
      writeResultFile(RESULT_PATH, invalid);
    } else {
      var sel = doc.selection;
      if (sel && sel.typename !== "TextRange") {
        for (var s = 0; s < sel.length; s++) savedSelection.push(sel[s]);
      }

      // 対象のうち最前面のもの（pageItems は前面→背面）
      var parent = items[0].parent;
      var front = null;
      for (var f = 0; f < parent.pageItems.length && !front; f++) {
        for (var g = 0; g < items.length; g++) {
          if (parent.pageItems[f] == items[g]) { front = items[g]; break; }
        }
      }

      // 先頭の UUID が最背面、末尾が最前面
      work = parent.groupItems.add();
      for (var c = 0; c < items.length; c++) {
        var copy = items[c].duplicate(work, ElementPlacement.PLACEATBEGINNING);
        copy.note = PF_MARK;
      }
      work.move(front, ElementPlacement.PLACEBEFORE);

      doc.selection = null;
      work.selected = true;
      executeMenuCommandSafe(PF_COMMANDS[params.operation]);
      executeMenuCommandSafe("expandStyle");
      if (!doc.selection || doc.selection.length !== 1) throw new Error("Illustrator returned an unexpected selection");
      work = doc.selection[0];

      var scan = pfScan(work, { marked: 0, rasters: 0, paths: 0 });
      var problem = "";
      if (scan.rasters > 0) problem = "One of the objects has an effect (such as a shadow) that would turn into an image. Remove the effect first, then add it to the result.";
      else if (scan.marked > 0 || scan.paths === 0) problem = "Illustrator found no resulting shape. The objects may not actually overlap, or the first object may be completely covered.";

      if (problem) {
        work.remove();
        work = null;
        pfRestoreSelection(doc, savedSelection);
        writeResultFile(RESULT_PATH, { error: true, message: problem + " Nothing was changed." });
      } else {
        // 中身が 1 つならグループを外す
        if (work.typename === "GroupItem" && work.pageItems.length === 1) {
          var only = work.pageItems[0];
          only.move(work, ElementPlacement.PLACEBEFORE);
          var shell = work;
          work = only;
          shell.remove();
        }
        work.note = "";
        work.name = params.name || "";
        var uuid = ensureUUID(work);

        if (params.keep_originals !== true) {
          originalsTouched = true;
          for (var r = 0; r < items.length; r++) items[r].remove();
        }
        pfRestoreSelection(doc, savedSelection);
        writeResultFile(RESULT_PATH, {
          success: true,
          uuid: uuid,
          operation: params.operation,
          pathCount: scan.paths,
          originals: params.keep_originals === true ? "kept" : "removed",
          verified: verifyItemDefault(work),
          coordinateSystem: "artboard-web"
        });
      }
    }
  } catch (e) {
    var failure = { error: true, message: "pathfinder failed: " + e.message, line: e.line };
    if (originalsTouched) {
      failure.message += ". Some originals may already have been removed; use undo to go back.";
    } else {
      var cleaned = true;
      if (work) {
        try { work.remove(); } catch(e2) { cleaned = false; }
      }
      failure.message += cleaned ? ". The original objects were not changed." : ". The original objects were not changed, but a temporary group may be left on top of them.";
    }
    if (doc) pfRestoreSelection(doc, savedSelection);
    writeResultFile(RESULT_PATH, failure);
  }
}
`;

export function register(server: McpServer): void {
  server.registerTool(
    'pathfinder',
    {
      title: 'Pathfinder',
      description:
        'Combine overlapping shapes into new paths: unite (merge into one), subtract (cut the later objects out of the first), intersect (keep only the shared area), exclude (keep everything but the overlap). Works on paths, compound paths, text and groups of these, all in the same layer or group. Text becomes outlines and can no longer be edited. The result is a new object with a new UUID and replaces the originals unless keep_originals is true. If there is no resulting shape, or an object has an effect such as a shadow, an error is returned and nothing is changed.',
      inputSchema: {
        operation: z.enum(['unite', 'subtract', 'intersect', 'exclude']).describe('How to combine the shapes'),
        uuids: z
          .array(z.string())
          .min(2)
          .describe('UUIDs of the objects. Order matters: for subtract the first is the base and all others are cut out of it; for the other operations the result takes the look of the last.'),
        name: z.string().optional().describe('Name for the resulting object'),
        keep_originals: coerceBoolean.optional().default(false).describe('Keep the original objects underneath the result'),
      },
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async (params) => {
      const result = await executeJsxHeavy(jsxCode, params);
      return formatToolResult(result);
    },
  );
}
