// message_chat: one of the user's chats sends another a message, whichever maker's model either one runs on.
//
// Claude Code lets its own chats message each other (SendMessage), but only Claude chats, over its own sockets. With
// this tool a Claude, Codex or Antigravity chat can write to any other chat of the same project, and the chat that gets
// it can answer the same way. The words go into the other chat as a prompt wrapped with who sent it (peer-text.mjs),
// so its model knows it is not the user, and its window shows it as a message from that chat, not one you typed.
//
//  - MESSAGE_CHAT              the tool, defined once for every engine (tool-registry.mjs): message_chat { chat, message }
//  - messageChat()             its handler: finds the chat the way read_chat does (read-chat.mjs findChats), then hands
//                              the message to the host, which delivers it (`ctx.chats.message`, src/main.mjs)
//  - messageChatTool()         the tool alone as an SDK tool, for Claude's canopy_chats server (beside read_chat)
//
// The host decides whether it can be delivered (a chat that runs without asking is not told what to do by a chat that
// asks first: the same rule Claude Code holds its own messages by), opens a chat that is not open yet in the
// background, and sends. A chat at work takes it into its current reply.
import { findChats, CHATS_SERVER } from './read-chat.mjs';
import { defineTool, sdkTool } from './tool-registry.mjs';

const soft = async (f) => { try { return await import(f); } catch (err) { return { __missing: String(err?.message ?? err) }; } };
const [sdk, zod] = await Promise.all([soft('@anthropic-ai/claude-agent-sdk'), soft('zod')]);

export const MESSAGE_CHAT_MISSING = !sdk.tool ? 'sdk' : !zod.z ? 'zod' : null;
export const MESSAGE_CHAT_TOOL = `mcp__${CHATS_SERVER}__message_chat`;
export const MESSAGE_CAP = 20_000;

export const MESSAGE_CHAT_DESCRIPTION = 'Send a message to another of the user\'s chats in this project (a Claude Code, Codex or Antigravity chat open in Canopy). ' +
  'Find the chat with read_chat first, then pass its id (or words from its title) as `chat`. ' +
  'The other chat gets your words as a message from this chat, not from the user, and works on it as a request; it can answer with message_chat. ' +
  'A message from another chat reaches you wrapped in <cross-session-message from="…" chat="<id>" engine="…">: to answer it, call message_chat with that chat id. ' +
  'Use it when the user asks you to tell, ask or hand something to another chat, or to answer a chat that wrote to you. Write the message so it stands on its own.';

export const MESSAGE_CHAT_BRIEF = 'Message another of the user\'s chats in this project (Claude Code, Codex or Antigravity), by id or title words from read_chat. ' +
  'It arrives as a message from this chat. A <cross-session-message chat="<id>"> you get is another chat writing to you: answer with message_chat to that id.';

const isPlain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
const errText = (err) => String(err?.message ?? err);
const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const toolResult = (text, isError = false) => ({ content: [{ type: 'text', text }], ...(isError && { isError: true }) });
const KIND = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' };
const line = (r) => `- "${r.title}" [id ${r.id}${r.engine && r.engine !== 'claude' ? `, ${KIND[r.engine] ?? r.engine}` : ''}]`;

/**
 * The handler of message_chat. Never throws: what goes wrong is said in the result, with what to do next.
 * @param {{ chat?: string, message?: string }} args
 * @param {{ cwd?: string, sessionId?: string | null, engine?: string, chats?: { list: Function, message?: Function } }} ctx
 *   the calling chat (tool-registry.mjs). `chats.message({ to, text, from })` is the host's delivery: it resolves to
 *   { ok: true, state } (`state`: 'working' when the other chat took it into a reply already running) or
 *   { ok: false, reason } (said to the model as it is).
 */
export async function messageChat(args, ctx = {}) {
  try {
    const a = isPlain(args) ? args : {};
    const query = typeof a.chat === 'string' ? a.chat.trim() : '';
    const text = typeof a.message === 'string' ? a.message.trim() : '';
    if (!query) return toolResult('Say which chat to message: pass its id or words from its title as `chat`. read_chat with no arguments lists them.', true);
    if (!text) return toolResult('The message is empty. Pass the words to send as `message`.', true);
    if (text.length > MESSAGE_CAP) return toolResult(`That message is too long (${text.length.toLocaleString('en-US')} characters; the limit is ${MESSAGE_CAP.toLocaleString('en-US')}). Send a shorter one, or point the other chat at a file.`, true);
    const src = ctx.chats;
    if (typeof src?.message !== 'function') return toolResult('This chat cannot message other chats here. Ask the user to pass the message on.', true);
    const cwd = typeof ctx.cwd === 'string' ? ctx.cwd : '';
    if (!cwd) return toolResult('message_chat cannot tell which project this chat belongs to. Ask the user to pass the message on.', true);
    const all = (await src.list(cwd)).filter((r) => isPlain(r) && typeof r.id === 'string');
    const self = ctx.sessionId ?? null;
    const others = all.filter((r) => r.id !== self);
    const hits = findChats(others, query);
    if (!hits.length) {
      const mine = all.find((r) => r.id === self);
      if (mine && findChats([mine], query, { loose: false }).length) return toolResult('That is this chat. Pick another one: read_chat with no arguments lists them.', true);
      return toolResult(`No chat here matches "${clip(query, 80)}". Call read_chat with no arguments for the chats of this project and pass one\'s id; if it is not there, ask the user which chat they mean.`, true);
    }
    if (hits.length > 1) {
      const shown = hits.slice(0, 5);
      return toolResult([`${hits.length} chats match "${clip(query, 80)}", so nothing was sent. Call message_chat again with the id of the one you mean:`,
        ...shown.map(line), ...(hits.length > shown.length ? [`and ${hits.length - shown.length} more.`] : [])].join('\n'), true);
    }
    const to = hits[0];
    const me = all.find((r) => r.id === self);
    const r = await src.message({ to, text, from: { id: self, cwd, engine: ctx.engine ?? 'claude', title: me?.title ?? null } });
    if (!r?.ok) return toolResult(`Not delivered to "${to.title}": ${r?.reason ?? 'the app could not deliver it'}`, true);
    const where = r.state === 'working' ? ' It was working, so it takes your message into the reply it is writing.' : r.state === 'opened' ? ' It was not open, so it was opened in the background to answer.' : '';
    return toolResult(`Delivered to "${to.title}" [id ${to.id}].${where} Its answer, if it sends one, comes back to you as a message from that chat. Do not wait for it unless your task needs it.`);
  } catch (err) {
    return toolResult(`message_chat failed: ${clip(errText(err), 200)}. Try once more; if it fails again, ask the user to pass the message on.`, true);
  }
}

/**
 * The tool as every engine gets it. It never asks: the chats are the user's own, and the host refuses a message that
 * would let a chat that asks first steer one that does not.
 */
export const MESSAGE_CHAT = defineTool({
  name: 'message_chat',
  home: CHATS_SERVER,
  description: MESSAGE_CHAT_DESCRIPTION,
  brief: MESSAGE_CHAT_BRIEF,
  params: {
    chat: { type: 'string', required: true, description: 'The chat to message: its id (from read_chat, or the chat="…" of a message it sent you), or words from its title.' },
    message: { type: 'string', required: true, description: 'What to tell or ask it, written to stand on its own.' },
  },
  annotations: { title: 'Message another chat', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  available: (ctx) => typeof ctx?.chats?.message === 'function',
  run: (args, ctx) => messageChat(args, ctx),
});

/** message_chat as an SDK tool, for Claude's canopy_chats server. `chat()` is the calling chat (tool-registry.mjs `ctx`). */
export function messageChatTool({ chat }) {
  return sdkTool(MESSAGE_CHAT, sdk, zod.z, (args) => MESSAGE_CHAT.run(args, chat?.() ?? {}));
}
