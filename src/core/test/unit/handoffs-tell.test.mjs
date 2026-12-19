// What a session gone back to is told (src/handoffs.mjs back()) reaches the model exactly once: kept on disk until a
// turn of that session starts, so it goes with the next message whether Canopy restarts first or not, and never
// again after. The session is the real Claude one over fake-query.mjs; the host's event stream is stood in for by
// handing every event to the Handoffs, as main does.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import { createFake } from '../fake-query.mjs';
import { watch, within } from '../helpers.mjs';
import { Handoffs } from '../../../handoffs.mjs';
import { Session } from '../../session.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-unit-handoffs-tell-')));
const home = path.join(root, 'home'), work = path.join(root, 'work');
for (const d of [path.join(home, '.claude'), work]) fs.mkdirSync(d, { recursive: true });
after(() => fs.rmSync(root, { recursive: true, force: true }));

const A = '6f1c2c1e-7f0a-4c57-9d49-0d6a8f1f2b11', B = 'codex-b';
const CHANGE = 'Please keep the build offline.';
const ORIG = [{ kind: 'user-text', text: 'We named the feature Raincloud42', at: 100 }];

const open = [];
afterEach(async () => { for (const s of open.splice(0)) await within(s.dispose({ graceMs: 100 }), 4000, 'dispose').catch(() => {}); });

// The saved state and the data folder outlive a "restart": a new Handoffs over them is Canopy started again.
function world() {
  const dir = fs.mkdtempSync(path.join(root, 'data-'));
  let saved = { [B]: { from: { id: A, engine: 'claude', title: '', model: 'Opus' }, to: { engine: 'codex', model: 'GPT' }, cwd: work, at: 200, key: 'k' } };
  let codex = [{ kind: 'user-text', text: CHANGE, at: 300 }, { kind: 'assistant-text', text: 'OK', at: 301 }];
  let t = 400;
  const host = () => new Handoffs({ load: () => saved, save: (l) => { saved = structuredClone(l); }, dir, now: () => t, historyOf: async (id) => (id === A ? ORIG : codex) });
  return { host, dir, links: () => saved, addCodex: (evs) => { codex = [...codex, ...evs]; }, at: (v) => { t = v; } };
}

// One message to the Claude session A, made as main makes it, with every event passed through the Handoffs.
async function send(h, text, { handBack } = {}) {
  const fake = createFake();
  const s = new Session({ resume: A, cwd: work, claudePath: '/usr/bin/true', env: { PATH: '/usr/bin:/bin', HOME: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude') }, trusted: true, queryFn: fake.queryFn, ...h.sessionOpts({ resume: A, handBack }) });
  open.push(s);
  s.on('event', (ev) => h.onEvent(ev, { sessionId: s.sessionId ?? A, engine: 'claude' }));
  const w = watch(s);
  s.send(text);
  await w.waitFor((e) => e.kind === 'busy' && e.busy === false, { ms: 5000 });
  return JSON.stringify(fake.current.received[0].message.content);
}
const back = (h) => h.back({ from: B, to: A, fromModel: 'GPT', toModel: 'Opus' }, { cwd: work });

test('told once with the next message, sent before a restart: never again after it', async () => {
  const W = world();
  const h = W.host();
  const r = await back(h);
  assert.match(r.text, /keep the build offline/);
  assert.ok((await send(h, 'continue', { handBack: r.text })).includes(CHANGE));
  assert.equal((await send(W.host(), 'and again')).includes(CHANGE), false, 'taken in: not told twice');
  assert.equal(Object.values(W.links()).some((l) => l.tell), false);
});

test('told once with the next message after a restart, and not again', async () => {
  const W = world();
  await back(W.host());
  const restarted = W.host();
  assert.ok((await send(restarted, 'continue')).includes(CHANGE), 'kept across the restart');
  assert.equal((await send(W.host(), 'more')).includes(CHANGE), false);
  // Its folder goes with it.
  const kept = () => fs.readdirSync(W.dir).filter((n) => n.includes('back'));
  for (let i = 0; i < 100 && kept().length; i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(kept(), []);
});

test('never taken in, then away and back again: what it was told goes again, with what came since', async () => {
  const W = world();
  const h = W.host();
  await back(h);
  // Nothing got through on Claude (no turn started), and a message there kept the thread from unwinding: moved
  // to Codex again, more was said there, then back.
  W.at(500);
  const links = W.links();
  const awayAgain = { from: { id: A, engine: 'claude', model: 'Opus' }, to: { id: B, engine: 'codex', model: 'GPT' }, cwd: work, at: 500, back: true };
  Object.assign(links, { 'back-again': awayAgain });
  W.addCodex([{ kind: 'user-text', text: 'Also pin the versions.', at: 600 }]);
  W.at(700);
  const r = await back(W.host());
  assert.match(r.text, /keep the build offline/, 'the telling never taken in');
  assert.match(r.text, /pin the versions/, 'and what came since');
  assert.equal(Object.values(W.links()).filter((l) => l.tell).length, 1, 'one telling waits');
  const sent = await send(W.host(), 'go');
  assert.ok(sent.includes(CHANGE) && sent.includes('pin the versions'));
});
