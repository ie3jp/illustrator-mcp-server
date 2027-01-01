import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { executeToolJsx } from '../tool-executor.js';
import { coordinateSystemSchema } from '../session.js';
import {
  colorSchema,
  strokeSchema,
  COLOR_HELPERS_JSX,
  FONT_HELPERS_JSX,
  TEXT_CONTENTS_JSX,
  DESTRUCTIVE_ANNOTATIONS,
  PARAGRAPH_SPACING_JSX,
  spaceAfterSchema,
  spaceBeforeSchema,
} from './shared.js';

/** 名前は get_effects が返す blendingMode と同じ */
const BLENDING_MODES = {
  normal: 'NORMAL', multiply: 'MULTIPLY', screen: 'SCREEN', overlay: 'OVERLAY',
  softLight: 'SOFTLIGHT', hardLight: 'HARDLIGHT', colorDodge: 'COLORDODGE', colorBurn: 'COLORBURN',
  darken: 'DARKEN', lighten: 'LIGHTEN', difference: 'DIFFERENCE', exclusion: 'EXCLUSION',
  hue: 'HUE', saturationBlend: 'SATURATIONBLEND', colorBlend: 'COLORBLEND', luminosity: 'LUMINOSITY',
} as const;
const BLENDING_MODE_NAMES = Object.keys(BLENDING_MODES) as [keyof typeof BLENDING_MODES, ...(keyof typeof BLENDING_MODES)[]];

/**
 * modify_object — オブジェクトのプロパティ変更
 * @see https://ai-scripting.docsforadobe.dev/jsobjref/PageItem/ — position, width, height, opacity, locked, hidden, name
 *
 * rotation の累積角度はタグ (aiMcpRot) に記録するため、UI で直接回転するとずれる。
 *
 * グループ・複合パスの fill/stroke は UI と同様に配下の末端へ適用し、末端を読み返して検証する
 * （common.jsx の collectPaintLeaves / verifyPaintContainer）。
 */
const jsxCode = `
var preflight = preflightChecks();
if (preflight) {
  writeResultFile(RESULT_PATH, preflight);
} else {
  try {
    var params = readParamsFile(PARAMS_PATH);
    var doc = app.activeDocument;
    var coordSystem = params.coordinate_system || "artboard-web";
    ${COLOR_HELPERS_JSX}
    ${FONT_HELPERS_JSX}
    ${TEXT_CONTENTS_JSX}
    ${PARAGRAPH_SPACING_JSX}
    var BLENDING_MODES = ${JSON.stringify(BLENDING_MODES)};

    function applyFillToTarget(t, colorObj) {
      if (t.typename === "TextFrame") {
        t.textRange.characterAttributes.fillColor = createColor(colorObj);
      } else {
        applyOptionalFill(t, colorObj);
      }
    }

    function applyStrokeToTarget(t, strokeObj) {
      if (t.typename === "TextFrame") {
        var sca = t.textRange.characterAttributes;
        if (typeof strokeObj.width === "number") sca.strokeWeight = strokeObj.width;
        if (strokeObj.color) sca.strokeColor = createColor(strokeObj.color);
      } else {
        applyStroke(t, strokeObj, t.stroked);
      }
    }

    // 読み返した色が指定色と一致するか。true / false、色空間が違う場合は null
    // （ドキュメントのカラーモードへ Illustrator が変換した可能性があり、値では比較できない）
    function paintMatches(actual, req) {
      var tol = 0.5;
      if (!req || req.type === "none") return actual.type === "none";
      if (actual.type !== req.type) return actual.type === "none" ? false : null;
      if (req.type === "cmyk") {
        return Math.abs(actual.c - req.c) <= tol && Math.abs(actual.m - req.m) <= tol &&
               Math.abs(actual.y - req.y) <= tol && Math.abs(actual.k - req.k) <= tol;
      }
      if (req.type === "rgb") {
        return Math.abs(actual.r - req.r) <= tol && Math.abs(actual.g - req.g) <= tol &&
               Math.abs(actual.b - req.b) <= tol;
      }
      if (req.type === "gray") return Math.abs(actual.value - req.value) <= tol;
      return null;
    }

    // fill / stroke を末端へ適用して読み返す。report には件数、failed / warnings に失敗・スキップを積む
    function applyPaint(kind, targets, skipped, value, failed, warnings) {
      var report = { targets: targets.length, changed: 0 };
      var targetErrors = [];
      var mismatched = 0;
      var converted = 0;
      var textLineStyle = 0;
      var dashedNoStroke = 0;
      for (var ti = 0; ti < targets.length; ti++) {
        var t = targets[ti];
        try {
          var ok, before, after;
          if (kind === "fill") {
            before = readTargetFill(t);
            applyFillToTarget(t, value);
            after = readTargetFill(t);
            ok = paintMatches(after, value);
          } else {
            before = readTargetStroke(t).color;
            applyStrokeToTarget(t, value);
            var st = readTargetStroke(t);
            after = st.color;
            ok = true;
            if (value.color) {
              ok = paintMatches(st.color, value.color);
            }
            if (ok !== false && typeof value.width === "number" && !(value.color && value.color.type === "none") &&
                Math.abs(st.width - value.width) > 0.01) {
              ok = false;
            }
            if (value.dash || value.cap || typeof value.dash_offset === "number") {
              if (t.typename === "TextFrame") {
                textLineStyle++;
              } else {
                if (value.dash && t.strokeDashes.join() !== value.dash.join()) ok = false;
                if (value.dash && value.dash.length > 0 && !t.stroked) dashedNoStroke++;
              }
            }
          }
          // 色空間が違って値比較できない場合、書き込み前と同じ色のままなら反映されていないとみなす
          // （変換済みの同色が既に入っていた場合もここに入るが、偽成功よりは失敗として報告する）
          if (ok === null && jsonStringify(before) === jsonStringify(after)) ok = false;
          if (ok === false) {
            mismatched++;
          } else {
            if (ok === null) converted++;
            report.changed++;
          }
        } catch(eT) {
          targetErrors.push(eT.message);
        }
      }
      if (targets.length === 0) {
        failed.push({ property: kind, message: "no path or text object to paint in this " + getItemType(item) });
      }
      if (targetErrors.length > 0) {
        failed.push({ property: kind, message: "failed on " + targetErrors.length + " of " + targets.length + " objects (e.g. " + targetErrors[0] + ")" });
      }
      if (mismatched > 0) {
        failed.push({ property: kind, message: mismatched + " of " + targets.length + " objects did not take the requested value when read back (unchanged or different)" });
      }
      if (converted > 0) {
        warnings.push(kind + ": " + converted + " objects read back in a different color space (converted to the document color mode)");
      }
      if (textLineStyle > 0) {
        warnings.push("stroke: dash and cap were not applied to " + textLineStyle + " text object(s); Illustrator only supports them on paths");
      }
      if (dashedNoStroke > 0) {
        warnings.push("stroke: " + dashedNoStroke + " object(s) have a dash pattern but no visible stroke; set stroke.color to show it");
      }
      var skippedText = describeSkippedPaint(skipped);
      if (skippedText) {
        warnings.push(kind + ": skipped " + skippedText + " (cannot take or should not receive a " + kind + ")");
      }
      return report;
    }

    var item = findItemByUUID(params.uuid);
    // フォントが見つからなければ半端な状態を残さないよう、他のプロパティも含めて何も変更しない
    var resolvedFont = null;
    if (params.properties.font_name) {
      try { resolvedFont = app.textFonts.getByName(params.properties.font_name); } catch(eFont) { resolvedFont = null; }
    }
    if (!item) {
      writeResultFile(RESULT_PATH, { error: true, message: "No object found matching UUID: " + params.uuid });
    } else if (params.properties.font_name && !resolvedFont) {
      writeResultFile(RESULT_PATH, fontNotFoundResult(params.properties.font_name, true));
    } else {
      var props = params.properties;
      var failed = [];
      var warnings = [];

      function recordRotation(target, degrees) {
        if (!setItemMeta(target, "rot", String(Math.round(degrees * 1000) / 1000))) {
          warnings.push("rotation: rotated, but the angle could not be recorded; a later rotation_mode 'absolute' may be off");
        }
      }
      var abRect = (coordSystem === "artboard-web") ? getActiveArtboardRect() : null;

      // locked=false は他のプロパティ変更が弾かれないよう最初に適用する
      if (props.locked === false) {
        try { item.locked = false; }
        catch(e) { failed.push({ property: "locked", message: e.message }); }
      }

      if (typeof props.hidden === "boolean") {
        try { item.hidden = props.hidden; }
        catch(e) { failed.push({ property: "hidden", message: e.message }); }
      }

      if (props.position) {
        try {
          var pos = webToAiPoint(props.position.x, props.position.y, coordSystem, abRect);
          item.position = pos;
        } catch(e) { failed.push({ property: "position", message: e.message }); }
      }

      if (props.size) {
        try {
          if (typeof props.size.width === "number") {
            item.width = props.size.width;
          }
          if (typeof props.size.height === "number") {
            item.height = props.size.height;
          }
        } catch(e) { failed.push({ property: "size", message: e.message }); }
      }

      var isContainer = isPaintContainer(item);
      var paintTargets = null;
      var paintSkipped = {};
      var paintReport = {};
      if (typeof props.fill !== "undefined" || props.stroke) {
        paintTargets = collectPaintLeaves(item, paintSkipped);
      }

      if (typeof props.fill !== "undefined") {
        try {
          paintReport.fill = applyPaint("fill", paintTargets, paintSkipped, props.fill, failed, warnings);
        } catch(e) { failed.push({ property: "fill", message: e.message }); }
      }

      if (props.stroke) {
        try {
          paintReport.stroke = applyPaint("stroke", paintTargets, paintSkipped, props.stroke, failed, warnings);
        } catch(e) { failed.push({ property: "stroke", message: e.message }); }
      }

      if (typeof props.opacity === "number") {
        try { item.opacity = props.opacity; }
        catch(e) { failed.push({ property: "opacity", message: e.message }); }
      }

      if (props.blending_mode) {
        try {
          var blend = BlendModes[BLENDING_MODES[props.blending_mode]];
          item.blendingMode = blend;
          if (item.blendingMode !== blend) throw new Error("the object did not take the requested blending mode");
        } catch(e) { failed.push({ property: "blending_mode", message: e.message }); }
      }

      if (typeof props.rotation === "number") {
        try {
          var rotMode = props.rotation_mode || "delta";
          if (rotMode === "absolute") {
            // 記録済みの値から現在の累積回転角度を読み取り、差分を適用
            var currentDeg = parseFloat(getItemMeta(item, "rot")) || 0;
            var delta = props.rotation - currentDeg;
            if (Math.abs(delta) > 0.001) {
              item.rotate(delta);
            }
            recordRotation(item, props.rotation);
          } else {
            item.rotate(props.rotation);
            // delta 回転時も累積角度を更新
            var prevDeg = parseFloat(getItemMeta(item, "rot")) || 0;
            recordRotation(item, prevDeg + props.rotation);
          }
        }
        catch(e) { failed.push({ property: "rotation", message: e.message + " (line: " + (e.line || "?") + ")" }); }
      }

      if (typeof props.name === "string") {
        try { item.name = props.name; }
        catch(e) { failed.push({ property: "name", message: e.message }); }
      }

      if (typeof props.contents === "string") {
        try { item.contents = toTextContents(props.contents); }
        catch(e) { failed.push({ property: "contents", message: e.message }); }
      }

      if (resolvedFont) {
        try {
          // textRanges を回しながら書くと範囲が結合してインデックスがずれ MRAP になる（実機確認）ため全体に一度で設定する
          item.textRange.characterAttributes.textFont = resolvedFont;
        } catch(e) { failed.push({ property: "font_name", message: e.message }); }
      }

      if (typeof props.font_size === "number") {
        try {
          item.textRange.characterAttributes.size = props.font_size;
        } catch(e) { failed.push({ property: "font_size", message: e.message }); }
      }

      if (typeof props.tracking === "number") {
        try {
          item.textRange.characterAttributes.tracking = props.tracking;
        } catch(e) { failed.push({ property: "tracking", message: e.message }); }
      }

      if (typeof props.leading !== "undefined") {
        try {
          var lca = item.textRange.characterAttributes;
          if (props.leading === "auto") {
            lca.autoLeading = true;
          } else {
            lca.autoLeading = false;
            lca.leading = props.leading;
          }
        } catch(e) { failed.push({ property: "leading", message: e.message }); }
      }

      if (props.justification) {
        try {
          var justMap = { left: Justification.LEFT, center: Justification.CENTER, right: Justification.RIGHT };
          var wantJust = justMap[props.justification];
          item.textRange.paragraphAttributes.justification = wantJust;
          // Illustrator は「その段落の属性がすべて既定値になる」代入をエラーなしで無視する（2026 / 30.8.3 で実測）。
          // 中央揃えだけを設定した段落を left に戻すとこれに当たる。見た目に影響しない 0.01pt を段落後のアキに
          // 入れると既定値でない属性が残り、left が通る（この場合アキは必ず既定値の 0 なので、上書きしても失うものはない）
          // 参照は毎回 item.textRange から取り直す。戻り値は、揃えが反映されているか
          var fixJust = function(idx) {
            var jpa;
            try {
              jpa = item.textRange.paragraphs[idx].paragraphAttributes;
              if (jpa.justification === wantJust) return true;
            } catch (eJp) {
              // 空の段落は読めない（Illegal Argument）。書き込みは全体に済んでいるので飛ばす。
              // 散発的な内部エラー（MRAP）は反映されたか分からないので、飛ばさない
              if (isIllustratorInternalError(eJp)) throw eJp;
              return true;
            }
            if (jpa.spaceAfter === 0) jpa.spaceAfter = 0.01;
            jpa.justification = wantJust;
            return item.textRange.paragraphs[idx].paragraphAttributes.justification === wantJust;
          };
          var justCount = item.textRange.paragraphs.length;
          var justStuck = 0, justUnknown = 0, justErr = "";
          for (var ji = 0; ji < justCount; ji++) {
            for (var jTry = 0; jTry < 2; jTry++) {
              try {
                if (!fixJust(ji)) justStuck++;
                break;
              } catch (eJf) {
                if (!isIllustratorInternalError(eJf)) throw eJf;
                if (jTry === 1) { justUnknown++; justErr = eJf.message; }
              }
            }
          }
          if (justStuck > 0 || justUnknown > 0) {
            var justMsg = [];
            if (justStuck > 0) justMsg.push(justStuck + " paragraph(s) did not take the requested alignment");
            if (justUnknown > 0) justMsg.push(justUnknown + " paragraph(s) could not be checked (" + justErr + ")");
            throw new Error(justMsg.join("; "));
          }
        } catch(e) { failed.push({ property: "justification", message: e.message }); }
      }

      var wantsSpacing = typeof props.space_before === "number" || typeof props.space_after === "number";
      if (wantsSpacing) {
        try {
          if (item.typename !== "TextFrame") throw new Error("paragraph spacing only applies to text frames");
          applyParagraphSpacing(item, props.space_before, props.space_after);
        } catch(e) { failed.push({ property: "paragraph_spacing", message: e.message }); }
      }

      // locked=true は他の変更を全て終えてから最後に適用する
      if (props.locked === true) {
        try { item.locked = true; }
        catch(e) { failed.push({ property: "locked", message: e.message }); }
      }

      var verifiedState = verifyItem(item, coordSystem, abRect);
      if (isContainer) verifyPaintContainer(verifiedState, item);
      // 文字属性を変えたのに読み返せなければ、反映を確かめられないので失敗にする（値を省いて成功で返さない）
      var textPropsRequested = item.typename === "TextFrame" && (resolvedFont || typeof props.font_size === "number" ||
        typeof props.tracking === "number" || typeof props.leading !== "undefined" || props.justification ||
        typeof props.fill !== "undefined" || props.stroke);
      if (textPropsRequested && verifiedState.textReadError) {
        failed.push({ property: "verify", message: "could not read back the text attributes: " + verifiedState.textReadError });
      }
      if (item.typename === "TextFrame" && (typeof props.leading !== "undefined" || props.justification)) {
        try {
          var vl = readTextWhole(item, function(tr) {
            var vca = tr.characterAttributes;
            return { autoLeading: vca.autoLeading, leading: vca.leading };
          });
          verifiedState.autoLeading = vl.autoLeading;
          verifiedState.leading = vl.leading;
        } catch(eVL) {
          failed.push({ property: "verify", message: "could not read back leading: " + describeTextReadError(eVL) });
        }
        try {
          var vj = readTextWhole(item, function(tr) { return tr.paragraphAttributes.justification; });
          // ExtendScript は括弧なしの三項演算子の連鎖を誤評価するため必ず括弧で囲む
          verifiedState.justification = (vj === Justification.LEFT) ? "left" : ((vj === Justification.CENTER) ? "center" :
            ((vj === Justification.RIGHT) ? "right" : String(vj)));
        } catch(eVJ) {
          failed.push({ property: "verify", message: "could not read back justification: " + describeTextReadError(eVJ) });
        }
      }

      if (wantsSpacing && item.typename === "TextFrame") {
        try { verifiedState.paragraphSpacing = readParagraphSpacing(item); }
        catch(eVS) { failed.push({ property: "verify", message: "could not read back paragraph spacing: " + describeTextReadError(eVS) }); }
      }
      if (props.blending_mode) {
        for (var bm in BLENDING_MODES) {
          if (BLENDING_MODES.hasOwnProperty(bm) && item.blendingMode === BlendModes[BLENDING_MODES[bm]]) verifiedState.blendingMode = bm;
        }
      }

      var result = { success: failed.length === 0, uuid: params.uuid, coordinateSystem: coordSystem };
      if (failed.length > 0) result.failed = failed;
      if (warnings.length > 0) result.warnings = warnings;
      if (paintReport.fill || paintReport.stroke) result.painted = paintReport;
      result.verified = verifiedState;
      writeResultFile(RESULT_PATH, appendColorSpaceWarnings(result));
    }
  } catch (e) {
    writeResultFile(RESULT_PATH, { error: true, message: "Failed to modify object: " + e.message, line: e.line });
  }
}
`;

export function register(server: McpServer): void {
  server.registerTool(
    'modify_object',
    {
      title: 'Modify Object',
      description:
        'Modify properties of an existing object. fill/stroke on a group or compound path are applied to every path and text frame inside it (like Illustrator\'s UI; clipping paths and guides are skipped) and the result reports how many were changed (painted) and the colors they actually have (verified.descendantFills). success is false if any of them could not be painted. Per-property failures are listed in failed as { property, message }.',
      inputSchema: {
        uuid: z.string().describe('UUID of the target object'),
        properties: z
          .object({
            position: z
              .object({
                x: z.number().describe('X coordinate'),
                y: z.number().describe('Y coordinate'),
              })
              .optional()
              .describe('Position'),
            size: z
              .object({
                width: z.number().optional().describe('Width'),
                height: z.number().optional().describe('Height'),
              })
              .optional()
              .describe('Size'),
            fill: colorSchema.describe('Fill color. For text frames this is the character color; for groups/compound paths it is applied to all paths and text inside'),
            stroke: strokeSchema.describe('Stroke settings. For groups/compound paths it is applied to all paths and text inside'),
            opacity: z.number().optional().describe('Opacity (0-100)'),
            blending_mode: z.enum(BLENDING_MODE_NAMES).optional().describe('Blending mode, as in the Transparency panel. "normal" resets it. Works on paths, text, images and groups'),
            rotation: z.number().optional().describe('Rotation in degrees. Default mode is "delta" (additive). Use rotation_mode: "absolute" for target angle.'),
            rotation_mode: z.enum(['delta', 'absolute']).optional().default('delta').describe('delta = add to current rotation, absolute = set to exact angle'),
            name: z.string().optional().describe('Object name'),
            hidden: z.boolean().optional().describe('Hide (true) or show (false) the object without deleting it'),
            locked: z.boolean().optional().describe('Lock (true) or unlock (false) the object. Unlock is applied before other changes, lock after them'),
            contents: z.string().optional().describe('Text contents (for text frames). Use \\n for line breaks'),
            font_name: z.string().optional().describe('Exact font name for text frames, as listed by list_fonts (the \'name\' field, e.g. PostScript name \'HelveticaNeue-Bold\'). If not found, nothing is modified and an error with font_candidates is returned'),
            font_size: z.number().optional().describe('Font size (for text frames)'),
            tracking: z
              .number()
              .min(-1000)
              .max(10000)
              .optional()
              .describe(
                'Letter spacing (tracking) in 1/1000 em, for text frames. 0 = none, positive = looser, negative = tighter. Same units and range as Illustrator\'s Character panel.',
              ),
            justification: z
              .enum(['left', 'center', 'right'])
              .optional()
              .describe('Paragraph alignment for text frames, applied to all paragraphs'),
            space_before: spaceBeforeSchema,
            space_after: spaceAfterSchema,
            leading: z
              .union([z.number().positive(), z.literal('auto')])
              .optional()
              .describe('Line spacing (leading) in pt for text frames, or "auto" for auto leading. Omit to leave unchanged'),
          })
          .describe('Properties to modify'),
        coordinate_system: coordinateSystemSchema,
      },
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async (params) => {
      return executeToolJsx(jsxCode, params, { resolveCoordinate: true });
    },
  );
}
