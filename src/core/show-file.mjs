// show_file: the model opens a file beside the chat, in Canopy's document preview (renderer/src/lib/preview.ts), and
// can point at a page of it.
//
// Canopy already opens a document a turn made on its own, so the model rarely needs this. It is for pointing: "look
// at page 4", a file it did not make this turn ("pull up my résumé"), or the one file that matters when a turn made
// several.
//
//  - SHOW_FILE          the tool, defined once for every engine (tool-registry.mjs): show_file { path, page? }
//  - createShowFileServer()   the in-process MCP server that carries it in a Claude chat; a Codex chat gets the same
//                       tool through the relay (tool-relay.mjs)
//
// Like task, the tool keeps nothing: it checks that the file is there and is a kind the preview can show, and the
// window opens it from the call itself, so a saved chat shows the same row.
import { stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { defineTool, sdkTool } from './tool-registry.mjs';

const soft = async (f) => { try { return await import(f); } catch (err) { return { __missing: String(err?.message ?? err) }; } };
const [sdk, zod] = await Promise.all([soft('@anthropic-ai/claude-agent-sdk'), soft('zod')]);

export const SHOW_FILE_MISSING = !sdk.createSdkMcpServer || !sdk.tool ? 'sdk' : !zod.z ? 'zod' : null;
export const SHOW_FILE_SERVER = 'canopy_preview';
export const SHOW_FILE_TOOL = `mcp__${SHOW_FILE_SERVER}__show_file`;

// What the preview can draw (src/preview.mjs kindOf), by extension.
const SHOWABLE = new Set(('pdf png jpg jpeg gif webp svg bmp avif docx doc rtf pptx ppt xlsx xls pages key numbers odt odp ods ' +
  'html htm md markdown csv tsv txt mp4 mov m4v webm mp3 wav m4a aac flac ogg').split(' '));

export const SHOW_FILE_DESCRIPTION = 'Open a file beside the chat in Canopy, so the user sees it without leaving the app. ' +
  'Canopy already opens a document you made or changed this turn by itself, so call this only to point somewhere: ' +
  'a page to look at, a file you did not change this turn, or the one that matters when you made several. ' +
  'Works for PDF, Word, PowerPoint, Excel, Pages, Keynote, Numbers, images, HTML, Markdown, CSV, text, video and audio.';

/** One call. Nothing is kept: the window opens the file from the call. */
export async function runShowFile(args, ctx = {}) {
  const raw = typeof args?.path === 'string' ? args.path.trim() : '';
  if (!raw) return { content: [{ type: 'text', text: 'Give the path of the file to show.' }], isError: true };
  let full = raw.replace(/^file:\/\//, '').replace(/^~(?=\/|$)/, os.homedir());
  if (!path.isAbsolute(full)) full = path.resolve(ctx.cwd || os.homedir(), full);
  const ext = path.extname(full).slice(1).toLowerCase();
  if (!SHOWABLE.has(ext)) {
    return { content: [{ type: 'text', text: `Canopy can't show .${ext || 'this kind of'} files beside the chat. Tell the user where it is instead.` }], isError: true };
  }
  const st = await stat(full).catch(() => null);
  if (!st?.isFile()) return { content: [{ type: 'text', text: `There is no file at ${full}.` }], isError: true };
  const page = Number.isInteger(args?.page) && args.page > 0 ? args.page : null;
  return { content: [{ type: 'text', text: page ? `Shown beside the chat, at page ${page}.` : 'Shown beside the chat.' }] };
}

/** The tool as every engine gets it. Read-only: it changes nothing, so it runs in Plan mode too and never asks. */
export const SHOW_FILE = defineTool({
  name: 'show_file',
  home: SHOW_FILE_SERVER,
  description: SHOW_FILE_DESCRIPTION,
  params: {
    path: { type: 'string', description: 'The file to show: absolute, or relative to the project folder.', required: true },
    page: { type: 'integer', description: 'A PDF page to open at, counting from 1.', positive: true },
  },
  alwaysLoad: true,
  annotations: { title: 'Show file', readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  run: (args, ctx) => runShowFile(args, ctx),
});

/** The in-process MCP server that carries the tool in a Claude chat. `chat()` is the calling chat ({ cwd }). */
export function createShowFileServer({ chat } = {}) {
  return sdk.createSdkMcpServer({ name: SHOW_FILE_SERVER, version: '1.0.0', tools: [sdkTool(SHOW_FILE, sdk, zod.z, (args) => SHOW_FILE.run(args, chat?.() ?? {}))] });
}
