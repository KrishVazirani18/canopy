// A message one of the user's chats sent another through Canopy (message_chat, message-chat.mjs), as it travels.
//
// It goes into the other chat as an ordinary prompt, wrapped the way Claude Code wraps its own messages between
// sessions, with who sent it written on the wrapper:
//
//   <cross-session-message from="Fix the sidebar" chat="0b7f…" engine="codex">
//   Can you rebase onto main? I just merged the sidebar fix.
//   </cross-session-message>
//
// The model reading it knows it is not the user, which chat it came from and how to answer (message_chat with that
// `chat`). The wrapper is saved in the chat's transcript with the words, so every engine's adapter (adapter.mjs,
// codex-adapter.mjs, agy-adapter.mjs) reads it back, live or from history, as a message from another chat rather than
// one the user typed. Claude Code's own SendMessage wraps with no `chat` attribute and is told apart by its frame;
// this file only reads the wrapper Canopy wrote, which always has one.
//
// Nothing is imported: the adapters load this in every build.

export const PEER_ENGINES = Object.freeze(['claude', 'codex', 'antigravity']);
const TAG = 'cross-session-message';
const NAME_CAP = 80;

const attr = (s) => String(s ?? '').replace(/[\r\n\t]+/g, ' ').trim().replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unattr = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
// A body that names the closing tag would end the wrapper early: that one word is made harmless.
const defuse = (s) => s.replace(new RegExp(`</(${TAG})>`, 'gi'), '</$1\u200b>');
const undefuse = (s) => s.replace(new RegExp(`</(${TAG})\u200b>`, 'gi'), '</$1>');

/**
 * The prompt that carries `text` from one chat to another.
 * @param {string} text the sender's words
 * @param {{ title?: string, chat: string, engine: string }} from the sending chat: its name, id and engine
 */
export function wrapPeer(text, { title, chat, engine }) {
  const eng = PEER_ENGINES.includes(engine) ? engine : 'claude';
  return `<${TAG} from="${attr(title || 'Untitled chat').slice(0, 200)}" chat="${attr(chat)}" engine="${eng}">\n${defuse(String(text ?? '').trim())}\n</${TAG}>`;
}

const WRAP = new RegExp(`^\\s*<${TAG}\\s+([^>]*)>\\n?([\\s\\S]*?)\\n?</${TAG}>\\s*$`);
const ATTR = /([a-z]+)="([^"]*)"/g;

/**
 * A prompt Canopy wrapped (wrapPeer), read back: { text, from, chat, engine }, or null for anything else (Claude
 * Code's own wrapper has no `chat`, and a prompt that only quotes a wrapper inside other words is the user's).
 */
export function unwrapPeer(prompt) {
  if (typeof prompt !== 'string') return null;
  const m = WRAP.exec(prompt);
  if (!m) return null;
  const a = {};
  for (const [, k, v] of m[1].matchAll(ATTR)) a[k] = unattr(v);
  if (!a.chat) return null;
  const text = undefuse(m[2]).trim();
  if (!text) return null;
  return {
    text, from: String(a.from ?? '').trim().slice(0, NAME_CAP), chat: a.chat,
    engine: PEER_ENGINES.includes(a.engine) ? a.engine : 'claude',
  };
}

/** The event an adapter shows for a wrapped prompt (unwrapPeer's result): a message from another chat. */
export const peerEvent = (p, extra = {}) => ({
  kind: 'user-text', text: p.text, images: 0, documents: 0, origin: 'peer', from: p.from, fromChat: p.chat, fromEngine: p.engine, ...extra,
});
