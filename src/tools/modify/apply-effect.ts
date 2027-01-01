import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { executeJsxHeavy } from '../../executor/jsx-runner.js';
import { formatToolResult } from '../tool-executor.js';
import { DESTRUCTIVE_ANNOTATIONS, COLOR_HELPERS_JSX, cmykColorSchema, rgbColorSchema, grayColorSchema } from './shared.js';
import { EFFECT_GROUP_JSX } from './effect-group.js';

/** DeformStyle は 1 始まり。範囲外（0 や 16）は Illustrator が落ちるおそれがあるので、この一覧以外は渡さない */
export const WARP_STYLES = [
  'arc', 'arc_lower', 'arc_upper', 'arch', 'bulge', 'shell_lower', 'shell_upper', 'flag',
  'wave', 'fish', 'rise', 'fisheye', 'inflate', 'squeeze', 'twist',
] as const;

/**
 * apply_effect — 光彩・ぼかし・ワープ効果の追加・置き換え・削除
 *
 * JSX API: PageItem.applyEffect(liveEffectXML: String) → void
 *
 * 実機（2026 / 30.8.3・macOS）で確かめたこと:
 * - 光彩の色のキーは外側が sclr、内側が gclr（内側に sclr を渡しても無視されて白になる）
 * - 色の種別は 1=CMYK、5=RGB だけを書き出す（ドロップシャドウの同じ指定で、種別 4 は Illustrator がクラッシュした）
 */
const jsxCode = `
${COLOR_HELPERS_JSX}
${EFFECT_GROUP_JSX}

function aeNum(n) { return String(Number(Number(n).toFixed(4))); }

function aeFill(c, isCmyk) {
  if (c.type === "rgb") return "5 " + aeNum(c.r / 255) + " " + aeNum(c.g / 255) + " " + aeNum(c.b / 255);
  if (c.type === "cmyk") return "1 " + aeNum(c.c / 100) + " " + aeNum(c.m / 100) + " " + aeNum(c.y / 100) + " " + aeNum(c.k / 100);
  if (c.type === "gray") {
    if (isCmyk) return "1 0 0 0 " + aeNum(c.value / 100);
    var v = aeNum(1 - c.value / 100);
    return "5 " + v + " " + v + " " + v;
  }
  throw new Error("unsupported glow color type: " + c.type);
}

function aeXml(p, isCmyk) {
  var fx = function(name, data, entry) {
    return '<LiveEffect name="' + name + '"><Dict data="' + data + '">' + (entry || "") + '</Dict></LiveEffect>';
  };
  if (p.effect === "outer_glow" || p.effect === "inner_glow") {
    var inner = p.effect === "inner_glow";
    var blend = { normal: 0, multiply: 1, screen: 2 }[p.blend_mode];
    var entry = '<Entry name="' + (inner ? "gclr" : "sclr") + '" valueType="F"><Fill color="' + aeFill(p.color, isCmyk) + '"/></Entry>';
    return fx(inner ? "Adobe Inner Glow" : "Adobe Outer Glow",
      "R opac " + aeNum(p.opacity / 100) + " R blur " + aeNum(p.radius) + " I blnd " + blend + (inner ? " I csrc 0" : "") + " B usePSLBlur 1 ", entry);
  }
  if (p.effect === "feather") return fx("Adobe Fuzzy Mask", "R Radius " + aeNum(p.radius) + " ");
  if (p.effect === "blur") return fx("Adobe PSL Gaussian Blur", "R blur " + aeNum(p.radius) + " ");
  if (p.effect === "warp") {
    return fx("Adobe Deform", "I DeformStyle " + p.warpIndex + " B Rotate " + (p.warp_vertical ? 1 : 0) +
      " R DeformValue " + aeNum(p.bend / 100) + " R DeformVert " + aeNum(p.distort_vertical / 100) + " R DeformHoriz " + aeNum(p.distort_horizontal / 100) + " ");
  }
  throw new Error("unknown effect: " + p.effect);
}

var preflight = preflightChecks();
if (preflight) {
  writeResultFile(RESULT_PATH, preflight);
} else {
  try {
    var params = readParamsFile(PARAMS_PATH);
    var removing = params.action === "remove";
    var isCmyk = app.activeDocument.documentColorSpace === DocumentColorSpace.CMYK;
    var glow = params.effect === "outer_glow" || params.effect === "inner_glow";
    var xml = removing ? "" : aeXml(params, isCmyk);
    if (!removing && glow) _noteColorSpaceMismatch(params.color);
    var labels = { outer_glow: "Outer Glow", inner_glow: "Inner Glow", feather: "Feather", blur: "Blur", warp: "Warp" };
    writeResultFile(RESULT_PATH, appendColorSpaceWarnings(
      efRun(params, params.effect, labels[params.effect], removing, function(w) { w.applyEffect(xml); }, false)));
  } catch (e) {
    writeResultFile(RESULT_PATH, { error: true, message: "apply_effect failed: " + e.message, line: e.line });
  }
}
`;

export function register(server: McpServer): void {
  server.registerTool(
    'apply_effect',
    {
      title: 'Apply Effect',
      description:
        'Add, replace or remove a glow, soft edge (feather), blur or warp on paths, text, images or groups. These are live effects: text stays editable. Each effect sits in its own group around the object, so the object keeps its UUID; to restack it or group it with others, use the returned effectGroupUuid. Calling it again with the same effect replaces it; different effects can be combined, and a later one also acts on earlier ones (a warp also bends an existing glow). Effects added by hand in Illustrator are not detected.',
      inputSchema: {
        uuids: z.array(z.string()).min(1).describe('UUIDs of the objects'),
        effect: z.enum(['outer_glow', 'inner_glow', 'feather', 'blur', 'warp']).describe('feather = soft edges, blur = Gaussian blur of the whole object, warp = bend into an arc, flag, wave etc.'),
        action: z.enum(['set', 'remove']).optional().default('set').describe('set = add or replace, remove = remove this effect if this tool added it'),
        radius: z.number().min(0.1).max(250).optional().default(8).describe('Glow, feather or blur size in pt'),
        color: z
          .discriminatedUnion('type', [cmykColorSchema, rgbColorSchema, grayColorSchema])
          .optional()
          .default({ type: 'gray', value: 0 })
          .describe('Glow color (default white)'),
        opacity: z.number().min(0).max(100).optional().default(75).describe('Glow opacity in percent'),
        blend_mode: z.enum(['normal', 'screen', 'multiply']).optional().default('normal').describe('Glow blending. screen only lightens and multiply only darkens'),
        warp_style: z.enum(WARP_STYLES).optional().default('arc').describe('Warp shape, as in Effect > Warp'),
        bend: z.number().min(-100).max(100).optional().default(25).describe('Warp strength in percent; negative bends the other way'),
        warp_vertical: z.boolean().optional().default(false).describe('Warp along the vertical axis'),
        distort_horizontal: z.number().min(-100).max(100).optional().default(0).describe('Warp perspective left/right in percent'),
        distort_vertical: z.number().min(-100).max(100).optional().default(0).describe('Warp perspective top/bottom in percent'),
      },
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async (params) => formatToolResult(await executeJsxHeavy(jsxCode, {
      ...params,
      warpIndex: WARP_STYLES.indexOf(params.warp_style) + 1,
    })),
  );
}
