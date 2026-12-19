// Pick one immutable cutoff before creating a child. The source session is never resumed, stopped or rewound.
import os from 'node:os';
import { getSessionMessages } from '@anthropic-ai/claude-agent-sdk';
import { adaptHistory } from './core/adapter.mjs';
import { fork } from './core/sessions.mjs';
import { stripLeads } from './core/notes.mjs';
import { buildDigest } from './core/handoff.mjs';
import { mayTouch } from './core/remote-path.mjs';

const noReply = 'There isn’t a finished reply to fork yet.';
const missing = 'That message could not be found in the saved chat.';
const pending = 'That reply is still being saved. Try Fork again in a moment.';

function draftOf(text, images, expected) {
  if (images.length !== expected) throw new Error('An attachment from this message is unavailable. The fork could not be created.');
  return { text, images };
}

export async function forkClaudeChat({ id, cwd, before, session, title }, { read = getSessionMessages, copy = fork } = {}) {
  const active = () => session?.outbox?.all().map(e => e.id) ?? [];
  const wasActive = active();
  const rows = await read(id, { dir: cwd, includeSystemMessages: true });
  const activeIds = new Set([...wasActive, ...active()]);
  let end = rows.length;
  let draft = null;
  if (before) {
    end = rows.findIndex(row => row.uuid === before);
    if (end < 0) throw new Error(missing);
    const row = rows[end];
    const prompt = adaptHistory([row]).find(ev => ev.kind === 'user-text' && !ev.parent && !ev.origin && !ev.command && !ev.bash);
    if (!prompt) throw new Error(missing);
    if (prompt.documents) throw new Error('This message contains a document that cannot be restored to the composer.');
    const blocks = Array.isArray(row.message?.content) ? row.message.content : [];
    const text = prompt.images && !blocks.some(b => b.type === 'text' && b.text?.trim()) ? '' : prompt.text;
    draft = draftOf(text, blocks.filter(b => b.type === 'image' && b.source?.type === 'base64').map(b => ({ mediaType: b.source.media_type, data: b.source.data })), prompt.images);
  } else {
    const at = rows.findIndex(row => activeIds.has(row.uuid));
    if (at >= 0) end = at;
    else if (session?.turnInFlight?.() && !activeIds.size) throw new Error(pending);
  }
  // A fresh first-message draft has no earlier conversation, including when startup records precede it.
  const prior = rows.slice(0, end);
  if (!prior.some(row => row.type === 'assistant' || row.type === 'user')) {
    if (!draft) throw new Error(noReply);
    return { id: null, draft };
  }
  const last = draft ? prior.at(-1) : prior.findLast(row => row.type === 'assistant' && !row.parent_tool_use_id
    && (row.message?.stop_reason === 'end_turn' || (!row.message?.stop_reason && (typeof row.message?.content === 'string' ? row.message.content.trim()
      : row.message?.content?.some(b => b.type === 'text' && b.text?.trim()) && !row.message.content.some(b => b.type === 'tool_use')))));
  if (!last && !draft) throw new Error(noReply);
  if (!last?.uuid) throw new Error(pending);
  const result = await copy(id, cwd, { upToMessageId: last.uuid, title });
  if (!result.ok) throw new Error(result.message || 'Claude could not fork this chat.');
  return { id: result.sessionId, draft, model: prior.findLast(row => row.type === 'assistant')?.message?.model };
}

// A picture of the message is read back from the file Codex recorded (localImage). Codex's saved history names it, and
// a chat from Codex's own apps can name any path: one on another computer is not read (remote-path.mjs), unless it is
// in the chat's folder or the home folder on a server, and the fork says the attachment is unavailable.
export async function forkCodexChat({ id, before, session, cwd, title, loadImage, home = os.homedir(), platform = process.platform }, ask) {
  // Canopy's live bubble id and Codex's persisted item id can differ. Both name the same opening prompt.
  const sent = before && session?.sendTurns?.get(before);
  if (sent && !sent.first) throw new Error('Fork from the message that started this reply.');
  let cursor, found = false, lastTurnId, draft = null;
  do {
    // The summary view includes the opening prompt and leaves large tool output on disk.
    const page = await ask('thread/turns/list', { threadId: id, itemsView: 'summary', sortDirection: 'desc',
      limit: before ? 30 : 2, ...(cursor && { cursor }) });
    if (!Array.isArray(page?.data)) throw new Error(pending);
    for (const turn of page.data) {
      if (before && !found) {
        const users = turn.items?.filter(i => i.type === 'userMessage') ?? [];
        const item = sent?.turnId === turn.id ? users[0] : users.find(i => i.id === before || i.clientId === before);
        if (!item) continue;
        if (item !== users[0]) throw new Error('Fork from the message that started this reply.');
        const content = item.content ?? [];
        if (content.some(c => !['text', 'image', 'localImage'].includes(c.type))) throw new Error('This message contains an attachment that cannot be restored to the composer.');
        const text = content.filter(c => c.type === 'text').map(c => c.text).join('\n');
        const images = content.filter(c => c.type === 'image' || c.type === 'localImage');
        const restored = [];
        for (const image of images) {
          if (image.type === 'localImage' && loadImage) {
            if (typeof image.path !== 'string' || !mayTouch(image.path, [cwd, home], platform)) break;
            const attachment = await loadImage(image.path);
            if (!attachment) break;
            restored.push(attachment);
            continue;
          }
          const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([\s\S]+)$/i.exec(image.url ?? '');
          if (!match) break;
          restored.push({ mediaType: match[1], data: match[2] });
        }
        draft = draftOf(stripLeads(text), restored, images.length);
        found = true;
        continue;
      }
      if (turn.status !== 'completed' || turn.id === session?.active?.id) continue;
      if (!turn.id) throw new Error(pending);
      lastTurnId = turn.id;
      break;
    }
    if (page.nextCursor && page.nextCursor === cursor) throw new Error(pending);
    cursor = page.nextCursor;
  } while (!lastTurnId && cursor);
  if (before && !found) throw new Error(missing);
  if (!lastTurnId) {
    if (!draft) throw new Error(noReply);
    return { id: null, draft };
  }
  const r = await ask('thread/fork', { threadId: id, lastTurnId, cwd, excludeTurns: true });
  const child = r?.thread?.id;
  if (!child || child === id) throw new Error('Codex did not return a new chat.');
  // Older servers may ignore unfamiliar parameters. Never open a child that includes later messages.
  const tail = await ask('thread/turns/list', { threadId: child, itemsView: 'summary', sortDirection: 'desc', limit: 1 });
  if (tail?.data?.[0]?.id !== lastTurnId) {
    await ask('thread/archive', { threadId: child });
    throw new Error('This version of Codex did not fork at the selected reply. Update Codex and try again.');
  }
  await ask('thread/name/set', { threadId: child, name: title }).catch(() => {});
  return { id: child, draft, model: r.model };
}

/**
 * Fork an Antigravity chat, when nothing is running in it, as agy's own copy (`session/fork`, on the shared helper):
 *  - from the last finished reply, a copy of all of it: `copy()` resolves to { ok, id } or { ok: false };
 *  - from one of your messages, a copy of what came before it: `copy({ keep })`, `keep` the number of your messages
 *    before the cut as Canopy shows the chat; the message itself comes back as `draft`, for the composer, as Codex's
 *    fork does.
 * A copy is used only when agy makes one and it holds what it should (`verify(id, cut)` resolves to true; `cut` is
 * the `{ keep }` it was made with, or undefined for a whole one). Otherwise (a reply still running, or an agy that
 * cannot copy) the new chat is a draft that starts a new agy session, its first message carrying a digest of the
 * conversation up to the cut (core/handoff.mjs), as an edit does (`handoff`).
 * `events` is the chat as Canopy shows it (agy-chats.mjs history). Resolves to { id, draft, model, handoff?, kept?,
 * copied? }: `id` null for a draft; `kept` the number of your messages before the cut, for a draft that carries a digest.
 * Throws with words for the window when there is nothing to fork.
 */
export async function forkAgyChat({ events, before, session, cwd, mode, model, redact }, { copy, verify } = {}) {
  const list = Array.isArray(events) ? events : [];
  const top = (ev) => ev?.kind === 'user-text' && !ev.parent && !ev.parentToolUseId && !ev.agentId;
  let end = list.length;
  let draft = null;
  if (before) {
    end = list.findIndex((ev) => top(ev) && ev.uuid === before);
    if (end < 0) throw new Error(missing);
    const prompt = list[end];
    if (prompt.documents) throw new Error('This message contains a document that cannot be restored to the composer.');
    const images = Array.isArray(prompt.imageData) ? prompt.imageData.filter((im) => im?.data && im?.mediaType).map((im) => ({ mediaType: im.mediaType, data: im.data })) : [];
    const text = prompt.images && /^\[(?:image|\d+ images)\]$/.test(prompt.text ?? '') ? '' : stripLeads(prompt.text ?? '');
    draft = draftOf(text, images, prompt.images ?? 0);
  } else {
    // The last finished reply: a turn still running is left out.
    const last = list.findLastIndex((ev) => ev?.kind === 'turn-end');
    if (last < 0) throw new Error(noReply);
    end = last + 1;
  }
  const prior = list.slice(0, end);
  if (!prior.some((ev) => top(ev) || ev?.kind === 'assistant-text')) {
    if (!draft) throw new Error(noReply);
    return { id: null, draft, model: model ?? null };
  }
  const running = !!(session?.busy || session?.active);
  if (!running && typeof copy === 'function') {
    // agy's own copy of the chat: all of it, or (from one of your messages) the part before it, cut at `keep` of your
    // messages as Canopy shows them; the message itself goes back to the composer as `draft`, as Codex's fork does.
    const cut = draft ? { keep: prior.filter((ev) => ev?.kind === 'user-text').length } : undefined;
    const r = await Promise.resolve(copy(cut)).catch(() => null);
    // agy's copy is checked before it is used (`verify`: it holds what it should): one that does not is not opened.
    const good = r?.ok && typeof r.id === 'string' && r.id && (typeof verify !== 'function' || await Promise.resolve(verify(r.id, cut)).catch(() => false) === true);
    if (good) return { id: r.id, draft, model: model ?? null, copied: true };
  }
  const digest = buildDigest(prior, { cwd, mode: mode ?? 'default', ...(model && { fromModel: model }) }, typeof redact === 'function' ? { redact } : undefined);
  if (!digest?.text) throw new Error('This chat could not be forked.');
  // `kept`: how many of your messages the new chat starts with, so it shows them (agy-chats.mjs stitchAt).
  return { id: null, draft, model: model ?? null, handoff: digest.text, kept: prior.filter((ev) => ev?.kind === 'user-text').length };
}
