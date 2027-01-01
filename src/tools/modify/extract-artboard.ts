import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { executeJsxHeavy } from '../../executor/jsx-runner.js';
import { formatToolResult } from '../tool-executor.js';
import { ARTBOARD_COPY_JSX, DESTRUCTIVE_ANNOTATIONS, coerceBoolean } from './shared.js';
import { checkAbsoluteOutputPath, resolveOutputPath } from '../../utils/output-path.js';

/**
 * extract_artboard — 1 つのアートボードを独立した .ai ファイルに書き出す
 *
 * JSX API:
 *   Documents.addDocument(startupPreset, presetSettings) → Document
 *   PageItem.duplicate(relativeObject, insertionLocation) → PageItem（別文書のレイヤーへも複製できる）
 *   Document.saveAs(saveIn: File, options: IllustratorSaveOptions) → void
 *
 * 実機（2026 / 30.8.3・macOS）で確かめたこと:
 * - 別文書への複製は、ロック・非表示のアイテムやレイヤーからでも解除せずにでき、ロック/非表示の状態も引き継ぐ。
 *   元の文書は未保存扱いにならない
 * - 複製先のアートボード矩形を元と同じにしておくと座標もそのまま。設定できない場合に備えて差分は移動で直す
 * - クリップグループの visibleBounds は隠れた部分も含むので、クリップパスの範囲で判定する
 */
const jsxCode = `
${ARTBOARD_COPY_JSX}
// 文字クラス内の / も ExtendScript ではエスケープが要る（構文エラーになる）
// 省略時の保存先: 元の文書と同じフォルダに、アートボード名で。既存ファイルとは重ねない
function xaDefaultFile(src, artboardName) {
  var folder = Folder.desktop;
  try { if (src.fullName && src.fullName.exists) folder = src.fullName.parent; } catch(e) {}
  var base = artboardName.replace(/[\\\\\\/:*?"<>|]/g, "-").replace(/^[ .]+|[ .]+$/g, "") || "Artboard";
  var dir = folder.fsName + (Folder.fs === "Windows" ? "\\\\" : "/");
  var file = new File(dir + base + ".ai");
  for (var n = 2; file.exists; n++) file = new File(dir + base + "_" + n + ".ai");
  return file;
}

var preflight = preflightChecks();
if (preflight) {
  writeResultFile(RESULT_PATH, preflight);
} else {
  var src = app.activeDocument;
  var out = null;
  try {
    var params = readParamsFile(PARAMS_PATH);
    var idx = params.artboard_index;
    var invalid = null;
    var file = null;
    var stats = { count: 0, shared: 0, sharedNames: [], mixed: [] };
    var nodes = [];
    var rect, artboardName;

    if (idx >= src.artboards.length) {
      invalid = "Artboard index " + idx + " does not exist. This document has " + src.artboards.length + " artboard(s), numbered from 0.";
    } else {
      rect = src.artboards[idx].artboardRect;
      artboardName = src.artboards[idx].name;
      file = params.output_path ? new File(params.output_path) : xaDefaultFile(src, artboardName);
      if (!file.parent.exists) invalid = "Output directory does not exist: " + file.parent.fsName + ".";
      else if (xaIsOpen(file)) invalid = "That file is open in Illustrator: " + file.fsName + ". Close it or choose another path.";
      else if (file.exists && params.overwrite !== true) invalid = "File already exists: " + file.fsName + ". Pass overwrite: true to replace it, or choose another path.";
    }
    if (!invalid) {
      var others = [];
      for (var a = 0; a < src.artboards.length; a++) if (a !== idx) others.push(src.artboards[a].artboardRect);
      for (var l = 0; l < src.layers.length; l++) {
        var node = xaCollect(src.layers[l], rect, others, stats);
        if (node) nodes.push(node);
      }
      if (stats.count === 0) invalid = "Artboard '" + artboardName + "' is empty.";
    }

    if (invalid) {
      writeResultFile(RESULT_PATH, { error: true, message: invalid + " Nothing was saved." });
    } else {
      var overwritten = file.exists;
      var width = rect[2] - rect[0];
      var height = rect[1] - rect[3];
      var preset = new DocumentPreset();
      preset.width = width;
      preset.height = height;
      preset.colorMode = src.documentColorSpace;
      preset.units = src.rulerUnits;
      preset.title = artboardName;
      out = app.documents.addDocument(src.documentColorSpace === DocumentColorSpace.CMYK ? "Print" : "Web", preset);
      try { out.artboards[0].artboardRect = rect; } catch(e) {}
      out.artboards[0].name = artboardName;
      try { out.rasterEffectSettings = src.rasterEffectSettings; } catch(e) {}
      var at = out.artboards[0].artboardRect;

      var starter = out.layers[0];
      for (var n = nodes.length - 1; n >= 0; n--) xaCopyLayer(nodes[n], out, at[0] - rect[0], at[1] - rect[1]);
      starter.remove();

      var copied = 0;
      for (var p = 0; p < out.pageItems.length; p++) {
        if (out.pageItems[p].parent.typename === "Layer") copied++;
      }
      if (copied !== stats.count) throw new Error("only " + copied + " of " + stats.count + " objects were copied");

      var options = new IllustratorSaveOptions();
      options.pdfCompatible = true;
      options.embedICCProfile = true;
      out.saveAs(file, options);
      if (!file.exists) throw new Error("Illustrator did not write the file");

      var result = {
        success: true,
        path: file.fsName,
        artboard: { index: idx, name: artboardName, width: width, height: height },
        layerCount: nodes.length,
        objectCount: copied,
        overwritten: overwritten,
        activeDocument: params.open_result === true ? out.name : src.name
      };
      var warnings = [];
      if (stats.shared > 0) warnings.push(stats.shared + " object(s) also reach onto another artboard; they were copied whole.");
      if (stats.mixed.length > 0) warnings.push("Layers holding both objects and sublayers may stack in a different order; check: " + stats.mixed.join(", "));
      if (warnings.length > 0) result.warnings = warnings;

      if (params.open_result !== true) {
        out.close(SaveOptions.DONOTSAVECHANGES);
        app.activeDocument = src;
      }
      out = null;
      writeResultFile(RESULT_PATH, result);
    }
  } catch (e) {
    if (out) {
      try { out.close(SaveOptions.DONOTSAVECHANGES); } catch(e2) {}
      try { app.activeDocument = src; } catch(e3) {}
    }
    writeResultFile(RESULT_PATH, { error: true, message: "extract_artboard failed: " + e.message + ". The original document was not changed.", line: e.line });
  }
}
`;

export function register(server: McpServer): void {
  server.registerTool(
    'extract_artboard',
    {
      title: 'Extract Artboard',
      description:
        'Copy one artboard of the active document into its own .ai file, with its layers, live text, images and effects still editable. The original document is not changed and stays open and active unless open_result is true. Useful for working on one page of a large multi-artboard file. Use get_artboards to find the index. Everything that visibly overlaps the artboard is copied, including locked and hidden objects.',
      inputSchema: {
        artboard_index: z.number().int().min(0).describe('Artboard index (0-based), as listed by get_artboards'),
        output_path: z
          .string()
          .optional()
          .describe('Absolute path of the new .ai file (.ai is added if missing). If omitted, it is named after the artboard and saved next to the document (or on the Desktop if the document was never saved), without replacing existing files'),
        overwrite: coerceBoolean.optional().default(false).describe('Allow replacing an existing file at output_path'),
        open_result: coerceBoolean.optional().default(false).describe('Leave the new file open and make it the active document'),
      },
      // overwrite: true は既存ファイルを置き換えうる
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async (params) => {
      const resolved = { ...params };
      if (resolved.output_path !== undefined) {
        const pathError = checkAbsoluteOutputPath(resolved.output_path, 'output_path');
        if (pathError) return formatToolResult({ error: true, message: pathError });
        if (!/\.ai$/i.test(resolved.output_path)) resolved.output_path += '.ai';
        resolved.output_path = resolveOutputPath(resolved.output_path);
      }
      const result = await executeJsxHeavy(jsxCode, resolved);
      return formatToolResult(result);
    },
  );
}
