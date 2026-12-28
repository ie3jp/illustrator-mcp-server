import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { executeJsxHeavy } from '../../executor/jsx-runner.js';
import { formatToolResult } from '../tool-executor.js';
import { DESTRUCTIVE_ANNOTATIONS } from './shared.js';
import { EFFECT_GROUP_JSX } from './effect-group.js';

/**
 * fade_object — グラデーションの不透明マスクで、画像などを片側へ消えていくようにする
 *
 * JSX API: app.open(File, DocumentColorSpace) / PageItem.duplicate()
 *
 * 不透明マスクを作るスクリプト API はない。一時アクションを app.doScript() で流す方法は、
 * 実機（2026 / 30.8.3・macOS）で Illustrator が無限ループに入ることがあった（強制終了しかない）ので使わない。
 * 代わりに、ソフトマスク付きグループだけの小さな PDF を書き出して一時ドキュメントとして開き、
 * そのグループを複製して中身を対象と入れ替える。グラデーションのスウォッチも増えない。
 * - SVG の mask は不透明マスクにならない（乗算の重ねになる）
 * - 文書間の複製は座標が少しずれることがある。後から動かすとマスクだけ残るため、ずれを測って PDF 側で直す
 * - 同じ理由で、スクリプトで動かした対象は見えなくなる。設定を note に残し、refresh で作り直せるようにする
 */
const jsxCode = `
${EFFECT_GROUP_JSX}

function fdNum(n) { return String(Number(Number(n).toFixed(3))); }

function fdStream(dict, body) {
  return "<<" + dict + "/Length " + body.length + ">>\\nstream\\n" + body + "\\nendstream";
}

// b = [左, 上, 右, 下]（Illustrator の座標。PDF と同じ上向き）。マスク付きグループ 1 つだけの PDF
function fdPdf(b, s, isCmyk) {
  var pad = 1;
  var x = b[0] - pad, y = b[3] - pad, w = b[2] - b[0] + pad * 2, h = b[1] - b[3] + pad * 2;
  var box = fdNum(x) + " " + fdNum(y) + " " + fdNum(w) + " " + fdNum(h) + " re";
  var from = s.start / 100, to = s.end / 100, axis;
  if (s.direction === "right") axis = [b[0] + (b[2] - b[0]) * from, 0, b[0] + (b[2] - b[0]) * to, 0];
  else if (s.direction === "left") axis = [b[2] - (b[2] - b[0]) * from, 0, b[2] - (b[2] - b[0]) * to, 0];
  else if (s.direction === "down") axis = [0, b[1] - (b[1] - b[3]) * from, 0, b[1] - (b[1] - b[3]) * to];
  else axis = [0, b[3] + (b[1] - b[3]) * from, 0, b[3] + (b[1] - b[3]) * to];
  for (var a = 0; a < 4; a++) axis[a] = fdNum(axis[a]);
  var space = isCmyk ? "/DeviceCMYK" : "/DeviceRGB";
  var form = function(cs, res) {
    return "/Type/XObject/Subtype/Form/BBox[" + [fdNum(x), fdNum(y), fdNum(x + w), fdNum(y + h)].join(" ") + "]" +
      "/Group<</S/Transparency/CS" + cs + "/I true>>/Resources<<" + res + ">>";
  };
  var objs = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 1000 1000]/Contents 4 0 R/Group<</S/Transparency/CS" + space + ">>/Resources<</XObject<</X 5 0 R>>/ExtGState<</G 6 0 R>>>>>>",
    fdStream("", "q /G gs /X Do Q"),
    fdStream(form(space, ""), (isCmyk ? "0 0 0 1 k " : "0 0 0 rg ") + box + " f"),
    "<</Type/ExtGState/SMask<</Type/Mask/S/Luminosity/G 7 0 R>>>>",
    fdStream(form("/DeviceGray", "/Shading<</S 8 0 R>>"), "q " + box + " W n /S sh Q"),
    "<</ShadingType 2/ColorSpace/DeviceGray/Coords[" + axis.join(" ") + "]/Extend[true true]/Function<</FunctionType 2/Domain[0 1]/C0[1]/C1[" + fdNum(s.end_opacity / 100) + "]/N 1>>>>"
  ];
  var out = "%PDF-1.5\\n", off = [];
  for (var i = 0; i < objs.length; i++) { off.push(out.length); out += (i + 1) + " 0 obj\\n" + objs[i] + "\\nendobj\\n"; }
  var xref = out.length;
  out += "xref\\n0 " + (objs.length + 1) + "\\n0000000000 65535 f \\n";
  for (var k = 0; k < off.length; k++) out += ("0000000000" + off[k]).slice(-10) + " 00000 n \\n";
  return out + "trailer\\n<</Size " + (objs.length + 1) + "/Root 1 0 R>>\\nstartxref\\n" + xref + "\\n%%EOF\\n";
}

// PDF を開き、マスク付きグループを ref の手前へ複製して返す
function fdImport(doc, ref, b, s, isCmyk) {
  var f = new File(Folder.temp.fsName + "/illustrator-mcp-fade-" + new Date().getTime() + ".pdf");
  var tmp = null;
  try {
    f.encoding = "BINARY";
    f.lineFeed = "Unix";
    if (!f.open("w")) throw new Error("could not write a temporary file");
    f.write(fdPdf(b, s, isCmyk));
    f.close();
    tmp = app.open(f, isCmyk ? DocumentColorSpace.CMYK : DocumentColorSpace.RGB);
    // ページの外枠（クリップグループ）の中にある、クリップでないグループがマスクを持つ
    var g = tmp.pageItems[0], masked = null;
    if (g.typename === "GroupItem" && !g.clipped) masked = g;
    for (var i = 0; !masked && i < g.pageItems.length; i++) {
      if (g.pageItems[i].typename === "GroupItem" && !g.pageItems[i].clipped) masked = g.pageItems[i];
    }
    if (!masked) throw new Error("Illustrator did not import the opacity mask");
    // 別の文書のオブジェクトの隣へは直接複製できない（PARM エラー）ので、レイヤーに入れてから動かす
    var layer = ref.parent;
    while (layer.typename !== "Layer") layer = layer.parent;
    var copy = masked.duplicate(layer, ElementPlacement.PLACEATEND);
    copy.move(ref, ElementPlacement.PLACEBEFORE);
    return copy;
  } finally {
    if (tmp) { try { tmp.close(SaveOptions.DONOTSAVECHANGES); } catch (eT) {} }
    try { f.remove(); } catch (eF) {}
    app.activeDocument = doc;
  }
}

var preflight = preflightChecks();
if (preflight) {
  writeResultFile(RESULT_PATH, preflight);
} else {
  try {
    var params = readParamsFile(PARAMS_PATH);
    var doc = app.activeDocument;
    var isCmyk = doc.documentColorSpace === DocumentColorSpace.CMYK;
    var shift = [0, 0];
    var oldSel = [];
    try { for (var si = 0; si < doc.selection.length; si++) oldSel.push(doc.selection[si]); } catch (eSel) {}

    var result = efRun(params, "fade", "Fade", params.action === "remove", function(w, saved) {
      var s = { direction: params.direction, start: params.start, end: params.end, end_opacity: params.end_opacity };
      if (params.action === "refresh") {
        var v = String(saved).split("_");
        s = { direction: v[0], start: Number(v[1]), end: Number(v[2]), end_opacity: Number(v[3]) };
      }
      var b = w.visibleBounds;
      var m = null;
      try {
        for (var pass = 0; ; pass++) {
          m = fdImport(doc, w, [b[0] - shift[0], b[1] - shift[1], b[2] - shift[0], b[3] - shift[1]], s, isCmyk);
          var got = m.geometricBounds;
          var dx = (got[0] + got[2] - b[0] - b[2]) / 2, dy = (got[1] + got[3] - b[1] - b[3]) / 2;
          if (Math.abs(dx) < 0.05 && Math.abs(dy) < 0.05) break;
          m.remove();
          m = null;
          if (pass > 0) throw new Error("could not line the fade up with the object");
          shift = [shift[0] + dx, shift[1] + dy];
        }
        var filler = [];
        for (var i = 0; i < m.pageItems.length; i++) filler.push(m.pageItems[i]);
        w.pageItems[0].move(m, ElementPlacement.PLACEATEND);
        for (var k = 0; k < filler.length; k++) filler[k].remove();
      } catch (eM) {
        if (m && w.pageItems.length > 0) { try { m.remove(); } catch (eR) {} }
        throw eM;
      }
      m.name = "Fade";
      m.blendingMode = w.blendingMode;
      efDrop(w);
      ensureUUID(m);
      setNoteMeta(m, "fx", "fade");
      setNoteMeta(m, "fxargs", [s.direction, s.start, s.end, s.end_opacity].join("_"));
      return m;
    }, params.action === "refresh");
    try { doc.selection = oldSel.length > 0 ? oldSel : null; } catch (eRe) {}
    writeResultFile(RESULT_PATH, result);
  } catch (e) {
    writeResultFile(RESULT_PATH, { error: true, message: "fade_object failed: " + e.message, line: e.line });
  }
}
`;

export function register(server: McpServer): void {
  server.registerTool(
    'fade_object',
    {
      title: 'Fade Object',
      description:
        'Fade an image, text, shape or group out towards one side with a gradient opacity mask, so what is behind shows through. The object is placed in its own group named "Fade" and keeps its UUID. IMPORTANT: the fade does not follow the object. After moving, resizing or duplicating a faded object, call this again with action "refresh" or the object can disappear. remove brings the object back unfaded.',
      inputSchema: {
        uuids: z.array(z.string()).min(1).describe('UUIDs of the objects. Each one fades across its own width or height; group objects first to fade them as one'),
        action: z.enum(['set', 'refresh', 'remove']).optional().default('set').describe('set = add or replace, refresh = rebuild with the same settings at the current position, remove = remove the fade this tool added'),
        direction: z.enum(['left', 'right', 'up', 'down']).optional().default('right').describe('Side towards which the object disappears'),
        start: z.number().min(0).max(99).optional().default(30).describe('Where the fade starts, in percent of the way towards that side'),
        end: z.number().min(1).max(100).optional().default(100).describe('Where it reaches end_opacity, in percent; must be larger than start'),
        end_opacity: z.number().min(0).max(100).optional().default(0).describe('Opacity at the faded end in percent'),
      },
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async (params) => {
      if (params.action === 'set' && params.end <= params.start) {
        return formatToolResult({ error: true, message: 'end must be larger than start' });
      }
      return formatToolResult(await executeJsxHeavy(jsxCode, params));
    },
  );
}
