import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { executeJsx } from '../../executor/jsx-runner.js';
import { formatToolResult } from '../tool-executor.js';
import { DESTRUCTIVE_ANNOTATIONS } from './shared.js';

/**
 * image_trace — 画像トレース（拡張してパスにする）
 *
 * JSX API:
 *   RasterItem.trace() / PlacedItem.trace() → PluginItem
 *   TracingOptions.loadFromPreset(name) / TracingObject.expandTracing() → GroupItem
 *
 * trace() は元の画像をトレースオブジェクトに置き換えるので、複製をトレースして元の画像は失わない。
 */
const jsxCode = `
var preflight = preflightChecks();
if (preflight) {
  writeResultFile(RESULT_PATH, preflight);
} else {
  var work = null;
  try {
    var params = readParamsFile(PARAMS_PATH);
    var item = findItemByUUID(params.uuid);
    var presets = app.tracingPresetsList;
    // "[Default]" のような角かっこ付きの組み込み名は、かっこなしでも受け付ける
    var preset = null;
    for (var i = 0; i < presets.length; i++) {
      if (presets[i] === params.preset || presets[i] === "[" + params.preset + "]") { preset = presets[i]; break; }
    }
    var blocked = "";
    if (item && isItemEffectivelyLocked(item)) blocked = "locked, or in a locked group or layer";
    else if (item && !isItemEffectivelyVisible(item)) blocked = "hidden, or in a hidden group or layer";
    if (!item) {
      writeResultFile(RESULT_PATH, { error: true, message: "No object found with UUID: " + params.uuid });
    } else if (item.typename !== "RasterItem" && item.typename !== "PlacedItem") {
      writeResultFile(RESULT_PATH, { error: true, message: "Not an image: " + item.typename + ". Only embedded or linked images can be traced." });
    } else if (blocked) {
      writeResultFile(RESULT_PATH, { error: true, message: "Not traced: the image is " + blocked + "." });
    } else if (!preset) {
      writeResultFile(RESULT_PATH, { error: true, message: "Unknown tracing preset: " + params.preset, availablePresets: presets });
    } else {
      work = item.duplicate(item, ElementPlacement.PLACEBEFORE);
      work = work.trace();
      var opt = work.tracing.tracingOptions;
      opt.loadFromPreset(preset);
      if (typeof params.max_colors === "number") opt.maxColors = params.max_colors;
      if (typeof params.ignore_white === "boolean") opt.ignoreWhite = params.ignore_white;
      app.redraw();
      var paths = work.tracing.pathCount, anchors = work.tracing.anchorCount;
      if (paths === 0) throw new Error("the trace is empty; try another preset or ignore_white: false");
      if (paths > params.max_paths) {
        throw new Error("the result would have " + paths + " paths (limit " + params.max_paths + "). Use fewer colors, a simpler preset, or raise max_paths");
      }
      work = work.tracing.expandTracing();
      work.name = (item.name ? item.name + " " : "") + "Traced";
      work.note = "";
      var uuid = ensureUUID(work);
      if (params.original === "delete") item.remove();
      else if (params.original === "hide") item.hidden = true;
      var done = work;
      work = null;
      writeResultFile(RESULT_PATH, {
        success: true,
        uuid: uuid,
        preset: preset,
        pathCount: paths,
        anchorCount: anchors,
        original: params.original,
        verified: verifyItemDefault(done),
        coordinateSystem: "artboard-web"
      });
    }
  } catch (e) {
    // 元の画像には触れていないので、複製だけ消せば元どおり
    if (work) { try { work.remove(); } catch (eW) {} }
    writeResultFile(RESULT_PATH, { error: true, message: "image_trace failed: " + e.message, line: e.line });
  }
}
`;

export function register(server: McpServer): void {
  server.registerTool(
    'image_trace',
    {
      title: 'Image Trace',
      description:
        'Turn an embedded or linked image into editable vector shapes (Image Trace, expanded into a group). Works well for logos, line art and flat drawings; photos give thousands of paths. By default the original image is kept, hidden behind the result.',
      inputSchema: {
        uuid: z.string().describe('UUID of the image'),
        preset: z.string().optional().default('16 Colors').describe('Tracing preset name as shown in Illustrator, e.g. "3 Colors", "6 Colors", "16 Colors", "Black and White Logo", "Line Art", "High Fidelity Photo". Names depend on the Illustrator language; an unknown name returns the list'),
        max_colors: z.number().int().min(2).max(256).optional().describe('Override the number of colors (color and grayscale presets)'),
        ignore_white: z.boolean().optional().describe('Leave white areas empty instead of making white shapes'),
        original: z.enum(['hide', 'keep', 'delete']).optional().default('hide').describe('What happens to the original image'),
        max_paths: z.number().int().min(1).max(100000).optional().default(10000).describe('Stop without changes if the result would have more paths than this'),
      },
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    // 大きな画像のトレースは 1 分を超えることがある
    async (params) => formatToolResult(await executeJsx(jsxCode, params, { timeout: 300_000 })),
  );
}
