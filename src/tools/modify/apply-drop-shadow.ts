import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { executeJsx } from '../../executor/jsx-runner.js';
import { formatToolResult } from '../tool-executor.js';
import { DESTRUCTIVE_ANNOTATIONS, COLOR_HELPERS_JSX, cmykColorSchema, rgbColorSchema, grayColorSchema } from './shared.js';

/**
 * apply_drop_shadow — ドロップシャドウ効果の追加・置き換え・削除
 *
 * JSX API:
 *   PageItem.applyEffect(liveEffectXML: String) → void
 *   GroupItems.add() / PageItem.move()
 *
 * 影は対象そのものではなく、対象だけを入れた専用グループに付ける。
 * 実機（2026 / 30.8.3・macOS）で確かめたこと:
 * - applyEffect は置き換えではなく重ねがけになり、効果を個別に消す API はない。
 *   既定のグラフィックスタイルを当てれば消えるが、テキストやグループに黒い線が付き、線の位置（内側/中央）も
 *   変わって元に戻せない。専用グループなら入れ替えるだけで済み、対象の見た目には一切触れない
 * - 影の色は <Fill color="種別 値..."> で、種別は 1=CMYK、5=RGB（値は 0-1）。
 *   種別 4 を渡すと Illustrator がクラッシュする（SIGSEGV）ため、この 2 つ以外は決して書き出さない。
 *   種別 0（グレー）は RGB 文書と CMYK 文書で濃淡が逆になるので、文書のモードの色に直して渡す
 * - 専用グループはタグ（aiMcpShadow=1）で見分ける。note は他のプラグインのものなので書かない
 */
const jsxCode = `
${COLOR_HELPERS_JSX}
META_TAG_NAMES.shadow = "aiMcpShadow";

function dsNum(n) {
  // 指数表記（1e-7 など）を避ける
  return String(Number(Number(n).toFixed(4)));
}

function dsFill(c, isCmyk) {
  if (c.type === "rgb") return "5 " + dsNum(c.r / 255) + " " + dsNum(c.g / 255) + " " + dsNum(c.b / 255);
  if (c.type === "cmyk") return "1 " + dsNum(c.c / 100) + " " + dsNum(c.m / 100) + " " + dsNum(c.y / 100) + " " + dsNum(c.k / 100);
  if (c.type === "gray") {
    // value は 0=白、100=黒
    if (isCmyk) return "1 0 0 0 " + dsNum(c.value / 100);
    var v = dsNum(1 - c.value / 100);
    return "5 " + v + " " + v + " " + v;
  }
  throw new Error("unsupported shadow color type: " + c.type);
}

function dsXml(p, isCmyk) {
  var data = "R horz " + dsNum(p.offset_x) + " R vert " + dsNum(p.offset_y) + " R blur " + dsNum(p.blur) +
    " R opac " + dsNum(p.opacity / 100) + " R dark 100 I blnd " + (p.blend_mode === "normal" ? 0 : 1) +
    " I csrc " + (p.color ? 0 : 1) + " B usePSLBlur 1 B pair 1 ";
  var entry = p.color ? '<Entry name="sclr" valueType="F"><Fill color="' + dsFill(p.color, isCmyk) + '"/></Entry>' : "";
  return '<LiveEffect name="Adobe Drop Shadow"><Dict data="' + data + '">' + entry + '</Dict></LiveEffect>';
}

// apply_drop_shadow が作った専用グループか
function dsIsWrapper(obj) {
  if (!obj) return false;
  try { if (obj.typename !== "GroupItem") return false; } catch(e) { return false; }
  return getItemMeta(obj, "shadow") === "1";
}

// 編集できない理由。編集できるなら空文字
function dsBlocked(item) {
  if (isItemEffectivelyLocked(item)) return "locked, or in a locked group or layer";
  var clip = item.typename === "PathItem" ? item
    : (item.typename === "CompoundPathItem" && item.pathItems.length > 0 ? item.pathItems[0] : null);
  if (clip && clip.clipping === true) return "a clipping path; apply the shadow to its group instead";
  var obj = item;
  for (var depth = 0; obj && depth < 100; depth++) {
    var tn = "";
    try { tn = obj.typename; } catch(e) { break; }
    if (tn === "Document") break;
    if (tn === "Layer" && obj.visible === false) return "on a hidden layer";
    if (tn !== "Layer" && obj.hidden === true) return "hidden, or in a hidden group";
    try { obj = obj.parent; } catch(e2) { break; }
  }
  return "";
}

function dsRemoveIfPresent(group) {
  // 空になったグループは Illustrator が先に消していることがある
  try { if (group.pageItems.length === 0) group.remove(); } catch(e) {}
}

// 専用グループを作って影を付ける。影が付くまで対象は動かさない
function dsWrap(item, xml) {
  var wrapper = item.parent.groupItems.add();
  try {
    wrapper.move(item, ElementPlacement.PLACEBEFORE);
    wrapper.name = "Drop Shadow";
    ensureUUID(wrapper);
    // 目印がないと、後で入れ替えも削除もできない
    if (!setItemMeta(wrapper, "shadow", "1")) throw new Error("could not mark the shadow group");
    item.move(wrapper, ElementPlacement.PLACEATEND);
    // 効果付きグループの中では描画モードが背景に届かないので、グループ側へ移す
    if (item.blendingMode !== BlendModes.NORMAL) {
      wrapper.blendingMode = item.blendingMode;
      item.blendingMode = BlendModes.NORMAL;
    }
    wrapper.applyEffect(xml);
  } catch(e) {
    try { dsUnwrap(wrapper); } catch(e2) {}
    throw e;
  }
  return wrapper;
}

// 中身を元の階層へ戻して専用グループを消す
function dsUnwrap(wrapper) {
  var kids = [];
  for (var i = 0; i < wrapper.pageItems.length; i++) kids.push(wrapper.pageItems[i]);
  var blend = wrapper.blendingMode;
  for (var k = 0; k < kids.length; k++) {
    kids[k].move(wrapper, ElementPlacement.PLACEBEFORE);
    if (blend !== BlendModes.NORMAL) kids[k].blendingMode = blend;
  }
  dsRemoveIfPresent(wrapper);
}

var preflight = preflightChecks();
if (preflight) {
  writeResultFile(RESULT_PATH, preflight);
} else {
  try {
    var params = readParamsFile(PARAMS_PATH);
    var doc = app.activeDocument;
    var removing = params.action === "remove";
    var xml = removing ? "" : dsXml(params, doc.documentColorSpace === DocumentColorSpace.CMYK);
    if (!removing && params.color) _noteColorSpaceMismatch(params.color);

    var done = [];
    var groups = [];
    var notFound = [];
    var failed = [];
    var replaced = 0;
    for (var n = 0; n < params.uuids.length; n++) {
      var id = params.uuids[n];
      var item = findItemByUUID(id);
      if (!item) { notFound.push(id); continue; }
      try {
        var blocked = dsBlocked(item);
        if (blocked) { failed.push({ uuid: id, message: "Not changed: the object is " + blocked + "." }); continue; }
        // 専用グループの UUID を渡されたら中身を対象にする
        var old = dsIsWrapper(item) ? item : (dsIsWrapper(item.parent) ? item.parent : null);
        if (old && old.pageItems.length !== 1) {
          failed.push({ uuid: id, message: "Not changed: the shadow group around this object now holds " + old.pageItems.length + " objects. Use ungroup_objects on it first (this also removes the shadow): " + ensureUUID(old) });
          continue;
        }
        if (removing && !old) {
          failed.push({ uuid: id, message: "Not changed: no shadow from apply_drop_shadow on this object. Shadows added in Illustrator itself have to be removed there (Appearance panel)." });
          continue;
        }
        if (old) {
          if (old === item) item = old.pageItems[0];
          dsUnwrap(old);
          if (!removing) replaced++;
        }
        if (!removing) groups.push({ uuid: ensureUUID(item), shadowGroupUuid: ensureUUID(dsWrap(item, xml)) });
        done.push(item);
      } catch (itemErr) {
        failed.push({ uuid: id, message: itemErr.message });
      }
    }

    var verified = [];
    for (var d = 0; d < done.length; d++) verified.push(verifyItemDefault(done[d]));
    var result = {
      success: notFound.length === 0 && failed.length === 0,
      action: params.action,
      changedCount: done.length,
      replacedCount: replaced,
      shadowGroups: groups,
      notFound: notFound,
      failed: failed,
      verified: verified,
      coordinateSystem: "artboard-web"
    };
    writeResultFile(RESULT_PATH, appendColorSpaceWarnings(result));
  } catch (e) {
    writeResultFile(RESULT_PATH, { error: true, message: "apply_drop_shadow failed: " + e.message, line: e.line });
  }
}
`;

export function register(server: McpServer): void {
  server.registerTool(
    'apply_drop_shadow',
    {
      title: 'Apply Drop Shadow',
      description:
        'Add, replace or remove a drop shadow (live effect, stays editable in the Appearance panel) on paths, text, images or groups. The object is placed in its own group named "Drop Shadow" that carries the effect, so its look and UUID stay the same; to restack it or group it with others, use the returned shadowGroupUuid. Calling it again replaces the earlier shadow instead of stacking a second one, and remove takes the object back out of that group. Shadows added by hand in Illustrator are not detected. For one shadow behind several objects, group them first and pass the group UUID.',
      inputSchema: {
        uuids: z.array(z.string()).min(1).describe('UUIDs of the objects'),
        action: z.enum(['set', 'remove']).optional().default('set').describe('set = add or replace the shadow, remove = remove the shadow this tool added'),
        offset_x: z.number().min(-1000).max(1000).optional().default(5).describe('Horizontal offset in pt (positive = right)'),
        offset_y: z.number().min(-1000).max(1000).optional().default(5).describe('Vertical offset in pt (positive = down)'),
        blur: z.number().min(0).max(144).optional().default(5).describe('Blur in pt (0 = hard edge)'),
        opacity: z.number().min(0).max(100).optional().default(75).describe('Shadow opacity in percent'),
        color: z
          .discriminatedUnion('type', [cmykColorSchema, rgbColorSchema, grayColorSchema])
          .optional()
          .describe('Shadow color. Omit for a plain dark shadow.'),
        blend_mode: z.enum(['multiply', 'normal']).optional().default('multiply').describe('Use normal for light shadows on dark artwork; multiply cannot lighten'),
      },
      // 置き換え・削除では以前の影の設定が失われる
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async (params) => {
      const result = await executeJsx(jsxCode, params);
      return formatToolResult(result);
    },
  );
}
