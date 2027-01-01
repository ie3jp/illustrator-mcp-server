import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { executeJsx } from '../../executor/jsx-runner.js';
import { formatToolResult } from '../tool-executor.js';
import { DESTRUCTIVE_ANNOTATIONS } from './shared.js';

/**
 * manage_linked_images — リンク画像の差し替え・埋め込み
 *
 * @see https://ai-scripting.docsforadobe.dev/jsobjref/PlacedItem/ — PlacedItem.relink(), PlacedItem.embed()
 *
 * JSX API:
 *   PlacedItem.relink(linkFile: File) → void
 *   PlacedItem.embed() → void  (画像は RasterItem、ベクターの PDF は GroupItem に変換)
 */
const jsxCode = `
var preflight = preflightChecks();
if (preflight) {
  writeResultFile(RESULT_PATH, preflight);
} else {
  try {
    var params = readParamsFile(PARAMS_PATH);
    var doc = app.activeDocument;

    var item = findItemByUUID(params.uuid);
    if (!item) {
      writeResultFile(RESULT_PATH, { error: true, message: "Object not found: " + params.uuid });
    } else if (item.typename !== "PlacedItem") {
      writeResultFile(RESULT_PATH, { error: true, message: "Object is not a linked image (type: " + item.typename + ")" });
    } else {
      if (params.action === "relink") {
        if (!params.new_path) {
          writeResultFile(RESULT_PATH, { error: true, message: "new_path is required for relink" });
        } else {
          var newFile = new File(params.new_path);
          if (!newFile.exists) {
            writeResultFile(RESULT_PATH, { error: true, message: "File not found: " + params.new_path });
          } else {
            item.relink(newFile);
            writeResultFile(RESULT_PATH, {
              success: true,
              action: "relink",
              uuid: params.uuid,
              newPath: params.new_path,
              verified: verifyItemDefault(item),
              coordinateSystem: "artboard-web"
            });
          }
        }
      } else if (params.action === "embed") {
        var originalName = item.name || "";
        // note のうち、1.14.0 以前が付けた ID を除いたもの
        var originalNote = _readNote(item);
        if (extractUUIDFromNote(originalNote)) originalNote = (originalNote.charAt(36) === NOTE_UUID_SEPARATOR) ? originalNote.substring(37) : "";
        var embeddedItem = embedPlacedItem(doc, item, originalName);
        if (embeddedItem) {
          var embedResult = {
            success: true,
            action: "embed",
            previousUuid: params.uuid,
            newUuid: ensureUUID(embeddedItem),
            type: getItemType(embeddedItem),
            verified: verifyItemDefault(embeddedItem),
            coordinateSystem: "artboard-web"
          };
          if (originalNote && !_readNote(embeddedItem)) {
            embedResult.warnings = ["Illustrator dropped the object's note when embedding. If a plugin kept its data there (e.g. LaTeX2AI), the object can no longer be edited with that plugin. Use undo to get the linked item back."];
          }
          writeResultFile(RESULT_PATH, embedResult);
        } else {
          writeResultFile(RESULT_PATH, {
            error: true,
            message: "The image was embedded, but the resulting object could not be found"
          });
        }
      } else {
        writeResultFile(RESULT_PATH, { error: true, message: "Unknown action: " + params.action });
      }
    }
  } catch (e) {
    writeResultFile(RESULT_PATH, { error: true, message: "manage_linked_images failed: " + e.message, line: e.line });
  }
}
`;

export function register(server: McpServer): void {
  server.registerTool(
    'manage_linked_images',
    {
      title: 'Manage Linked Images',
      description:
        'Relink or embed a placed (linked) image. embed converts an image to a raster item, and a vector PDF to a group of editable paths and text (fonts missing on this machine may be substituted, and the object note is lost). Use newUuid from the result afterwards.',
      inputSchema: {
        uuid: z.string().describe('UUID of the placed (linked) image'),
        action: z.enum(['relink', 'embed']).describe('Action to perform'),
        new_path: z.string().optional().describe('New file path (required for relink)'),
      },
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async (params) => {
      const result = await executeJsx(jsxCode, params);
      return formatToolResult(result);
    },
  );
}
