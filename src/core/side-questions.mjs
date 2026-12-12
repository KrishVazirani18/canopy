// Side questions use the live chat's account and context. Only completed exchanges go into the
// next side question. The parent session never sees an ordinary send, steer or interrupt.
//
// An engine with no way to ask beside a chat's own conversation (Antigravity: ACP has no side channel) is given an
// asker of its own (`askers[engine]`): agyAsker asks agy in a throwaway session on the shared helper, seeded with a
// digest of the chat's finished exchanges, and lets it go. The chat's own process is not started for it.
import { ENGINES, engineFrom } from './engines.mjs';
import { buildDigest } from './handoff.mjs';
import { askAgy } from './agy-ask.mjs';

const unavailable = (engine) => `Update ${ENGINES[engineFrom(engine)].tool} to use side questions.`;
const noAnswer = 'There isn’t an answer in the current chat context.';
const fresh = () => ({ version: 0, history: [], pending: null, error: null });

async function sampleCodex(session, question, history, signal) {
  const proc = session.q;
  const threadId = session.threadId;
  const request = (method, params, opts) => proc.request(method, params, opts);
  let turnId = session.active?.id;
  if (!turnId) {
    const page = await request('thread/turns/list', { threadId, itemsView: 'summary', sortDirection: 'desc', limit: 1 }, { timeoutMs: 8000 });
    turnId = session.active?.id ?? page?.data?.[0]?.id;
  }
  if (!turnId) throw new Error('Send a message first, then ask a side question.');
  const prompt = [
    'Answer this side question from the current conversation. You can use the completed tool results already in context. Answer directly without calling tools.',
    history.length && 'Earlier side questions and answers:\n' + JSON.stringify(history),
    'Side question:\n' + question,
  ].filter(Boolean).join('\n\n');
  let requestId;
  const cancel = () => {
    if (requestId !== undefined) void request('thread/sample/cancel', { requestId }, { timeoutMs: 5000 }).catch(() => {});
  };
  signal.throwIfAborted();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const result = await request('thread/sample', { threadId, expectedTurnId: turnId, allowInProgressTurn: true, prompt }, {
      timeoutMs: 125_000,
      onRequestId(id) { requestId = id; if (signal.aborted) cancel(); },
    });
    return result?.text;
  } finally { signal.removeEventListener('abort', cancel); }
}

/** The words agy is asked a side question with: the chat as Canopy's record of it, then the question. */
export function sideQuestionPrompt(record, history, question) {
  return [
    'The user is in the middle of a conversation with a coding agent and asks you a side question about it. Below is Canopy\'s record of that conversation so far (its finished exchanges only).',
    record,
    'Answer the side question from that conversation. Answer directly and briefly. Do not call tools, do not change any file, and do not carry on the conversation\'s work.',
    history.length && 'Earlier side questions and answers:\n' + JSON.stringify(history),
    'Side question:\n' + question,
  ].filter(Boolean).join('\n\n');
}

/**
 * The side question asker for an Antigravity chat. `read(session)` gives the chat's events as Canopy shows them
 * (agy-chats.mjs history); `helperFor(session)` the AgyService to ask on (the chat's account's), or null when there
 * is none, and then the question is refused with words. Resolves to the answer's text.
 */
export function agyAsker({ read, helperFor, ask = askAgy, redact } = {}) {
  return async ({ session, question, history, signal }) => {
    const helper = typeof helperFor === 'function' ? helperFor(session) : null;
    if (!helper) throw new Error('Side questions are not available for a chat on this account yet.');
    const events = await read(session);
    const list = Array.isArray(events) ? events : [];
    // Only completed exchanges: a reply still running is left out.
    const end = list.findLastIndex((ev) => ev?.kind === 'turn-end');
    const done = end >= 0 ? list.slice(0, end + 1) : [];
    if (!done.some((ev) => ev?.kind === 'user-text')) throw new Error('Send a message first, then ask a side question.');
    signal?.throwIfAborted?.();
    const record = buildDigest(done, { cwd: session.cwd, mode: session.mode, ...(session.model && { fromModel: session.model }) }, typeof redact === 'function' ? { redact } : undefined).text;
    const r = await ask(helper, { text: sideQuestionPrompt(record, history, question), model: session.model ?? null, effort: 'lowest', signal });
    if (signal?.aborted) throw new Error('Stopped.');
    if (!r?.ok) throw new Error(r?.message || 'Antigravity did not answer.');
    return r.text;
  };
}

async function answer(session, engine, question, history, signal, askers) {
  if (typeof askers?.[engine] === 'function') return askers[engine]({ session, question, history, signal });
  const id = session.sessionId;
  if (!session.q) {
    const ready = await session.warm();
    if (!ready?.ok) throw new Error(ready?.message || 'This chat could not start.');
  }
  signal.throwIfAborted();
  if (session.sessionId !== id || !session.q) throw new Error('This chat is no longer open.');
  if (engine === 'codex') return sampleCodex(session, question, history, signal);
  if (typeof session.q.askSideQuestion !== 'function') throw new Error(unavailable(engine));
  const result = await session.q.askSideQuestion(question, { history, signal });
  return result?.response;
}

/**
 * @param {(event: object) => void} changed   the window hears of every change
 * @param {{ [engine: string]: (o: { session, question, history, signal }) => Promise<string> }} [askers]
 */
export function createSideQuestions(changed, askers = {}) {
  const chats = new Map();
  return function sideQuestion(session, input = {}) {
    const { engine, sessionId, action, question } = input;
    if (!session || !sessionId || session.sessionId !== sessionId || (session.engine ?? 'claude') !== engine) {
      throw new Error('This chat is no longer open.');
    }
    const key = engine + ':' + sessionId;
    let entry = chats.get(key);
    if (!entry) {
      if (action === 'read') return fresh();
      entry = { view: fresh(), request: null };
      chats.set(key, entry);
    }
    const publish = (patch) => {
      entry.view = { ...entry.view, ...patch, version: entry.view.version + 1 };
      changed({ engine, sessionId, view: entry.view });
      return entry.view;
    };
    if (action === 'read') return entry.view;
    if (action === 'cancel' || action === 'clear') {
      entry.request?.abort();
      entry.request = null;
      return publish({ pending: null, error: null, ...(action === 'clear' && { history: [] }) });
    }
    if (action !== 'ask' || typeof question !== 'string' || !question.trim()) throw new Error('Enter a side question.');
    if (entry.request) throw new Error('A side question is already running.');
    const controller = new AbortController();
    entry.request = controller;
    const history = entry.view.history;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)]);
    const pending = publish({ pending: question, error: null });
    // The signal cancels the underlying request. Settle the panel even when an old CLI never acknowledges it.
    const timeout = () => {
      if (entry.request !== controller || controller.signal.aborted) return;
      entry.request = null;
      publish({ pending: null, error: { question, message: 'The side question timed out.' } });
    };
    signal.addEventListener('abort', timeout, { once: true });
    void answer(session, engine, question, history, signal, askers).then((response) => {
      if (entry.request !== controller) return;
      if (typeof response !== 'string' || !response.trim()) throw new Error(noAnswer);
      publish({ history: [...history, { question, response }].slice(-20), pending: null });
    }).catch((err) => {
      if (entry.request !== controller) return;
      const reason = err?.message ?? 'The side question failed.';
      const unsupported = err?.rpcCode === -32601 || /unknown (?:request|method|control)|unsupported (?:request|control)|method not found/i.test(reason);
      const message = unsupported ? unavailable(engine) : session.redact?.(reason) ?? reason;
      publish({ pending: null, error: { question, message } });
    }).finally(() => {
      signal.removeEventListener('abort', timeout);
      if (entry.request === controller) entry.request = null;
    });
    return pending;
  };
}
