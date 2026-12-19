// Where the main screen's messages go (B01). The window's store is bound to the chat its open put on screen and names
// it in every call; main (ChatHost.screenChat) refuses a call for a chat that is no longer the one on screen. An open
// that fails before it takes the screen leaves the chat you were in where it was (lib/open-rules.ts). A message that
// goes nowhere comes back to the message box it was typed in, never into another chat's (lib/composer-drafts.ts).
//
// The store is the real one, with a stand-in bridge to main whose `session:*` calls go through a real ChatHost the
// way src/main.mjs wires them: the chat named must be main's `current`.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { HERE } from '../helpers.mjs';
import { ChatHost } from '../../../chats.mjs';

registerHooks({
  resolve(specifier, context, nextResolve) {
    try { return nextResolve(specifier, context); }
    catch (err) {
      if (specifier.startsWith('.') && !path.extname(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

class Stub extends EventEmitter {
  constructor(opts) { super(); this.cwd = opts.cwd; this.sessionId = opts.resume ?? null; this.busy = false; this.closed = false; this.pending = new Map(); this.sentTo = []; this.answers = []; this.stops = 0; }
  reportedBusy() { return this.busy; }
  send(text, images, opts) {
    // The engine turns a message down as Session.send does: it says why in the chat (an error event), and sends nothing.
    if (text.length > 1000) { this.emit('event', { kind: 'error', code: 'invalid-input', message: 'That message is too long to send.', recoverable: true }); return { ok: false, code: 'invalid-input', message: 'That message is too long to send.' }; }
    this.sentTo.push({ text, images, id: opts?.id }); return { ok: true, id: opts?.id };
  }
  respond(id, answer) { this.answers.push({ id, answer }); return { ok: true }; }
  async interrupt() { this.stops++; return { ok: true }; }
  async dispose() {}
  close() { this.closed = true; }
}

// Main, as src/main.mjs has it: a ChatHost, and `current`, the session on the main screen (set only by an open that
// is still the latest when it lands).
const main = { chats: null, current: null, sessions: [] };
function resetMain() {
  main.sessions = [];
  main.chats = new ChatHost({ create: (o) => { const s = new Stub(o); main.sessions.push(s); return s; }, send() {}, maxIdle: 8 });
  main.current = null;
}
async function mainOpen(cwd, resume) {
  const r = await main.chats.open(cwd, resume);
  main.current = r.session;
  return r.sid;
}
const STALE = { ok: false, code: 'stale', error: 'Another chat is open now, so this didn’t go to it.' };
const onScreen = (sid) => main.chats.screenChat(sid, main.current);
const canopy = {
  send: async (text, images, id, sid) => {
    const c = onScreen(sid);
    if (!c) return STALE;
    const sent = c.session.send(text, images, { id });
    return sent?.ok === false ? { ok: false, code: sent.code, error: sent.message, reported: true } : { ok: true };
  },
  respond: async (id, answer, sid) => { const c = onScreen(sid); if (!c) return STALE; c.session.respond(id, answer); return { ok: true }; },
  interrupt: async (sid) => { const c = onScreen(sid); return c ? main.chats.stop(c.sid) : STALE; },
  queue: async (text, images, sid) => { const c = onScreen(sid); return c ? main.chats.queueAdd(c.sid, text, images) : STALE; },
  set: async () => ({ ok: true }), context: async () => null,
};
const listeners = new Map();
globalThis.window = {
  canopy,
  addEventListener: (type, f) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(f); },
  removeEventListener: (type, f) => listeners.get(type)?.delete(f),
  dispatchEvent: (ev) => { for (const f of listeners.get(ev.type) ?? []) f(ev); return true; },
};
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.requestAnimationFrame = (f) => setTimeout(f, 0);
globalThis.cancelAnimationFrame = (t) => clearTimeout(t);

const lib = (file) => import(pathToFileURL(path.resolve(HERE, '../../../renderer/src/lib', file)).href).catch((err) => ({ __missing: String(err?.message ?? err) }));
const [S, D, R] = await Promise.all([lib('store.ts'), lib('composer-drafts.ts'), lib('open-rules.ts')]);
const missing = S.__missing ?? false; // the rest is new with these rules: missing, its tests fail
const IMAGE = { mediaType: 'image/png', data: 'iVBORw0KGgo=' };
const settle = () => new Promise((r) => setTimeout(r, 5));
const users = (store) => store.items.filter((it) => it.t === 'user').map((it) => it.text);
const errors = (store) => store.items.filter((it) => it.t === 'error').map((it) => it.message);

beforeEach(() => { resetMain(); listeners.clear(); });

test('a message typed after a failed open never reaches the chat that was on screen before', { skip: missing }, async () => {
  const store = new S.Store();
  const a = await mainOpen('/p/alpha', null);
  store.opening(); store.bind(a);
  store.draftKey = 'new:/p/alpha';
  store.dispatch('control in A', []);
  await settle();
  assert.deepEqual(main.sessions[0].sentTo.map((m) => m.text), ['control in A']);

  // Beta's open took the screen (a new chat shows at once), then failed: its folder is gone. Main never moved.
  store.reset(); store.opening();
  store.draftKey = 'new:/p/beta';
  store.bind(null);
  store.dispatch('intended for B', []);
  await settle();
  assert.deepEqual(main.sessions[0].sentTo.map((m) => m.text), ['control in A'], 'Alpha got nothing more');
  assert.deepEqual(users(store), [], 'no bubble for a message that went nowhere');
  assert.equal(errors(store).length, 1);
  assert.equal(D.drafts.get('new:/p/beta'), 'intended for B', 'the words are back in Beta\'s box');
  assert.equal(D.drafts.get('new:/p/alpha'), '', 'and never in Alpha\'s');
});

test('rapid A, B, C: what is typed while B opens waits for B, and is refused when C replaces it', { skip: missing }, async () => {
  const store = new S.Store();
  const a = await mainOpen('/p/a', 'A');
  store.opening(); store.bind(a);
  // B takes the screen; a message is typed into it before it is open.
  store.reset(); store.opening(); store.draftKey = 's:B';
  store.dispatch('for B', []);
  // C is clicked before B lands: B's screen is gone, so is what was sent from it.
  store.reset(); store.opening(); store.draftKey = 's:C';
  const c = await mainOpen('/p/c', 'C');
  store.bind(c);
  await settle();
  assert.deepEqual(main.sessions.map((s) => s.sentTo.length), [0, 0], 'neither A nor C got B\'s message');
  assert.equal(D.drafts.get('s:B'), 'for B', 'it waits in B\'s own draft');
  store.dispatch('for C', []);
  await settle();
  assert.deepEqual(main.sessions[1].sentTo.map((m) => m.text), ['for C']);
});

test('main refuses a call for a chat that is no longer on screen: a send, an answer to its question, a stop', { skip: missing }, async () => {
  const store = new S.Store();
  const a = await mainOpen('/p/a', 'A');
  store.opening(); store.bind(a);
  store.draftKey = 's:A';
  // Main moved on to B (a newer open landed) while the window still shows A.
  await mainOpen('/p/b', 'B');
  const [sA, sB] = main.sessions;
  store.dispatch('meant for A', []);
  await store.respond(7, { action: 'allow' });
  await store.interrupt();
  await settle();
  assert.equal(sB.sentTo.length + sB.answers.length + sB.stops, 0, 'B was never sent, answered or stopped from A\'s screen');
  assert.equal(sA.sentTo.length, 0, 'and A is not the chat on screen either');
  assert.equal(D.drafts.get('s:A'), 'meant for A');
  assert.match(errors(store).at(-1), /Another chat is open now/);
});

test('screenChat: the named chat while it is on screen; none for a stale, unknown or closed one; no name means on screen', async () => {
  const a = await mainOpen('/p/a', 'A');
  assert.equal(main.chats.screenChat(a, main.current)?.session, main.sessions[0]);
  assert.equal(main.chats.screenChat(undefined, main.current)?.sid, a);
  const b = await mainOpen('/p/b', 'B');
  assert.equal(main.chats.screenChat(a, main.current), null);
  assert.equal(main.chats.screenChat('nope', main.current), null);
  assert.equal(main.chats.screenChat(b, main.current)?.sid, b);
  main.current.closed = true;
  assert.equal(main.chats.screenChat(b, main.current), null);
});

test('a failed open keeps the chat that was on screen only when the open never took the screen', { skip: missing }, () => {
  const shown = { failed: false };
  assert.equal(R.failedOpenStays({ entered: false, switched: false, shown, opening: false }), true, 'a missing folder: stay where you were');
  assert.equal(R.failedOpenStays({ entered: true, switched: false, shown, opening: false }), false, 'a new chat already showed: it says what went wrong');
  assert.equal(R.failedOpenStays({ entered: false, switched: false, shown, opening: true }), false, 'an earlier click holds the screen: nothing to go back to');
  assert.equal(R.failedOpenStays({ entered: false, switched: false, shown: { failed: true }, opening: false }), false);
  assert.equal(R.failedOpenStays({ entered: false, switched: false, shown: null, opening: false }), false);
  assert.equal(R.failedOpenStays({ entered: false, switched: true, shown, opening: false }), true, 'a refused move');
});

test('a returned message goes into the box that shows its draft, in front of what is typed there, and nowhere else', { skip: missing }, () => {
  const taken = [];
  window.addEventListener(D.DRAFT_RETURNED, (e) => { if (e.detail.key === 's:shown' && !e.detail.taken) { e.detail.taken = true; taken.push(e.detail.text); } });
  D.returnDraft('s:shown', { text: 'one', images: [] });
  assert.deepEqual(taken, ['one']);
  assert.equal(D.drafts.get('s:shown'), '', 'taken by the box: not saved twice');
  D.drafts.set('s:away', 'typed later');
  const im = { mediaType: 'image/png', data: 'iVBORw0KGgo=' };
  D.returnDraft('s:away', { text: 'queued first\n\n@src/a.ts', images: [im] });
  assert.equal(D.drafts.get('s:away'), 'queued first\n\ntyped later');
  assert.deepEqual(D.draftFiles.get('s:away'), ['src/a.ts']);
  assert.deepEqual(D.takeReturnedImages('s:away'), [im]);
  assert.deepEqual(D.takeReturnedImages('s:away'), [], 'handed over once');
  D.returnDraft(null, { text: 'no box', images: [] }); // a store no box ever showed: nothing to put it in, nothing thrown
});

test('a message the engine turns down is not left as a bubble: the reason once, the words back in the box, one send after the fix', { skip: missing }, async () => {
  const store = new S.Store();
  const a = await mainOpen('/p/a', 'A');
  store.opening(); store.bind(a);
  store.draftKey = 's:refused';
  // The chat's events reach this store, as the window routes them.
  main.sessions[0].on('event', (ev) => store.handle(ev));
  const big = 'x'.repeat(1001);
  store.dispatch(big, [IMAGE]);
  await settle();
  assert.deepEqual(users(store), [], 'no bubble that looks sent and editable');
  assert.deepEqual(errors(store), ['That message is too long to send.'], 'said once');
  assert.equal(D.drafts.get('s:refused'), big, 'the words are back in the box');
  assert.deepEqual(D.takeReturnedImages('s:refused'), [IMAGE], 'and the image');
  // Shortened and sent again: it goes out once.
  store.dispatch('x'.repeat(10), []);
  await settle();
  assert.deepEqual(main.sessions[0].sentTo.map((m) => m.text.length), [10]);
  assert.deepEqual(users(store), ['x'.repeat(10)]);
});
