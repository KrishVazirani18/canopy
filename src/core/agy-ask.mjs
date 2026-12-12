// One question to Antigravity outside any chat: a chat's name (agy-titles.mjs) and a side question (side-questions.mjs),
// and agy's own copy of a chat (chat-forks.mjs). Both are the shared helper's (AgyService, agy-host.mjs), never
// `agy -p`; this file keeps the shapes their callers take:
//
//   askAgy(service, { text, … })        AgyService.ask: a throwaway session in Canopy's scratch folder, no MCP servers,
//                                       the cheapest model at its lowest thinking level, one prompt, closed after.
//                                       Nothing in it can change a file (every permission is answered "cancelled").
//                                       The session stays in agy's own list of conversations (ACP has no call to forget
//                                       one); agy-listed.mjs and chat-import.mjs leave out the scratch folder's sessions.
//   forkAgySession(service, id, { … })  AgyService.fork: agy's copy of a saved chat, whole or up to a message
//
// Both resolve to { ok: true, … } or { ok: false, code, message }. Never throw.
import { AGY_TIMEOUTS, cheapestModel, lowestEffort, replyOf } from './agy-host.mjs';

export { cheapestModel, lowestEffort, replyOf };
export const ASK_TIMEOUT_MS = AGY_TIMEOUTS.ask;

const str = (v) => (typeof v === 'string' && v ? v : null);

/**
 * Ask agy one question in a session of its own on `service` (an AgyService): { ok: true, text, model } or
 * { ok: false, code, message }.
 * @param {object} service
 * @param {{ text: string, model?: string | null, effort?: 'lowest' | string | null, mode?: string | null, cwd?: string,
 *   additionalDirectories?: string[], timeoutMs?: number, signal?: AbortSignal }} opts
 *   `model`: the model to ask (null or one agy does not offer: the cheapest it does). `effort`: 'lowest' (default),
 *   a thinking level, or null for agy's own. `mode`: agy's mode id for the session ('plan'), or null for its default.
 */
export async function askAgy(service, { text, model = null, effort = 'lowest', mode = null, cwd, additionalDirectories, timeoutMs = ASK_TIMEOUT_MS, signal } = {}) {
  if (!service || typeof service.ask !== 'function') return { ok: false, code: 'unavailable', message: 'Antigravity is not available.' };
  if (typeof text !== 'string' || !text.trim()) return { ok: false, code: 'invalid-input', message: 'There is nothing to ask.' };
  try {
    const r = await service.ask({ prompt: text, model, effort, mode, cwd, additionalDirectories, timeoutMs, signal });
    return r?.ok ? { ok: true, text: r.text, model: r.model ?? null } : { ok: false, code: r?.code ?? 'failed', message: r?.message ?? 'Antigravity did not answer.' };
  } catch (err) { return { ok: false, code: 'failed', message: String(err?.message ?? err) }; }
}

/**
 * agy's own copy of a saved chat (ACP `session/fork`), on the shared helper: { ok: true, id } with the new chat's id,
 * or { ok: false, code, message } (`unsupported` when this agy cannot make it). Whole, or up to a point: `before` (a
 * user message as the chat shows it: the copy holds what came before it), `keep` (the copy holds that many of the
 * user's messages, counted as agy replays the chat) or `messageId` (one of agy's replies: the copy ends after its
 * turn). Nothing is prompted, and the copy is let go of on the helper at once.
 */
export async function forkAgySession(service, sessionId, { cwd, before, keep, messageId, additionalDirectories } = {}) {
  if (!service || typeof service.fork !== 'function') return { ok: false, code: 'unavailable', message: 'Antigravity is not available.' };
  if (!str(sessionId) || !str(cwd)) return { ok: false, code: 'invalid-input', message: 'Which chat?' };
  try {
    const r = await service.fork(sessionId, {
      cwd, ...(str(before) && { before }), ...(keep != null && { keep }), ...(str(messageId) && { messageId }),
      ...(Array.isArray(additionalDirectories) && { additionalDirectories }),
    });
    return r?.ok ? { ok: true, id: r.id } : { ok: false, code: r?.code ?? 'failed', message: r?.message ?? 'Antigravity could not copy the chat.' };
  } catch (err) { return { ok: false, code: 'failed', message: String(err?.message ?? err) }; }
}
