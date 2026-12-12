// Plays what real agy 1.5.29 said (fixtures/agy-*.jsonl, recorded by agy-record.mjs) into the fake `agy acp` (fake-agy.mjs),
// so the code under test meets the real traffic and not only what a test script writes by hand.
//
//   const fake = createFakeAgy({ real: true, title: false });
//   fake.script = replayScript(fake, 'command-allow');     // the first session/prompt is answered as agy answered it
//   …s.send('Run this exact shell command: ls')…
//   replayLog(fake)                                        // what the client said back to each request agy made
//
// A script plays the recorded turn line by line, from the prompt to its answer: `session/update` lines as updates, a
// request of agy's (a permission) as a request whose answer is awaited (the session's own, not the recorded one), a
// recorded `session/cancel` or second `session/prompt` as "wait until the client does that" (so a test stops or steers
// when it likes), and the answer to the prompt as the answer. What the recording shows agy saying after the answer
// (a title, the commands) is played too. A recording with several turns plays the next one at the next prompt.
//
// The recorded session id is swapped for the live one; nothing else in a line is touched. Reading from a recording is
// by file name without the `agy-` prefix and extension: 'edit', 'steer', 'load'.
import { agyFixture } from './fake-agy.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A recording's lines. */
export const rowsOf = (name) => agyFixture(`agy-${name}`);

/** The `session/update` params agy replayed for each `session/load` in a recording: [{ sessionId, updates, result }]. */
export function loadsOf(name) {
  const rows = rowsOf(name);
  const out = [];
  const open = new Map();
  for (const r of rows) {
    const m = r.msg;
    if (!m) continue;
    if (r.dir === 'out' && m.method === 'session/load') open.set(m.id, { sessionId: m.params?.sessionId ?? null, cwd: m.params?.cwd ?? null, updates: [], result: null, error: null });
    else if (r.dir === 'in' && m.method === 'session/update') {
      // A load's replay is every update for its session between the request and its answer.
      for (const l of open.values()) if (!l.done && l.sessionId === m.params?.sessionId) l.updates.push(m.params);
    } else if (r.dir === 'in' && m.id !== undefined && !m.method && open.has(m.id)) {
      const l = open.get(m.id);
      l.done = true;
      l.result = m.result ?? null;
      l.error = m.error ?? null;
      out.push(l);
    }
  }
  return out;
}

/** What agy answered to the first call of `method` in a recording: { result } or { error }. */
export function answerOf(name, method, nth = 0) {
  const rows = rowsOf(name);
  const asked = rows.filter((l) => l.dir === 'out' && l.msg?.method === method)[nth];
  const hit = asked ? rows.find((l) => l.dir === 'in' && !l.msg?.method && l.msg?.id === asked.msg.id) : null;
  return hit ? (hit.msg.error ? { error: hit.msg.error } : { result: hit.msg.result }) : null;
}

/** The recorded client lines of a kind, in order: params of every `session/set_config_option` and so on. */
export const sentIn = (name, method) => rowsOf(name).filter((l) => l.dir === 'out' && l.msg?.method === method).map((l) => l.msg.params);

/** The lines that agy's side of a recording wrote for a method it was asked, as { params, answer }. */
export function exchanges(name, method) {
  const rows = rowsOf(name);
  return rows.filter((l) => l.dir === 'out' && l.msg?.method === method).map((l) => {
    const hit = rows.find((x) => x.dir === 'in' && !x.msg?.method && x.msg?.id === l.msg.id);
    return { params: l.msg.params, answer: hit?.msg ?? null };
  });
}

/**
 * A `fake.script` that plays the recording `name`. Every request of agy's the script made, with the client's answer, is
 * kept in `fake.replayed` ([{ method, params, reply }]); a failure of the script itself is `fake.scriptError`.
 */
export function replayScript(fake, name, { onlyTurns = null } = {}) {
  const rows = rowsOf(name);
  const prompts = rows.map((r, i) => (r.dir === 'out' && r.msg?.method === 'session/prompt' ? i : -1)).filter((i) => i >= 0);
  let next = 0; // the recorded prompt the next live prompt answers
  fake.replayed = [];
  return (child) => {
    const mine = next++;
    if (onlyTurns && !onlyTurns.includes(mine)) { setImmediate(() => child.playText()); return; }
    play(child, mine).catch((err) => { fake.scriptError = err; });
  };

  async function play(child, k) {
    const sid = child.turn.sessionId;
    let i = prompts[k];
    if (i === undefined) throw new Error(`the recording ${name} has no prompt number ${k + 1}`);
    const cancelsBefore = child.sent('session/cancel').length;
    // Recorded prompt id -> the id the client gave it, by order.
    const live = new Map();
    const liveOf = (recordedId) => live.get(recordedId);
    const claim = (recordedId) => { const sent = child.sent('session/prompt'); live.set(recordedId, sent[sent.length - 1].id); };
    claim(rows[i].msg.id);
    let inflight = 1;
    let promptsSeen = child.sent('session/prompt').length;
    i += 1;
    for (; i < rows.length; i++) {
      const r = rows[i];
      const m = r.msg;
      if (!m) continue;
      if (r.dir === 'out') {
        if (m.method === 'session/cancel') { while (child.sent('session/cancel').length <= cancelsBefore && !child.exited) await sleep(2); }
        else if (m.method === 'session/prompt') {
          promptsSeen += 1;
          while (child.sent('session/prompt').length < promptsSeen && !child.exited) await sleep(2);
          claim(m.id);
          inflight += 1;
        }
        continue;
      }
      if (r.dir !== 'in' || child.exited) continue;
      if (m.method === 'session/update') { child.update(m.params.update, sid); continue; }
      if (m.method && m.id !== undefined) {
        const { answer } = child.ask(m.method, { ...m.params, sessionId: sid });
        const got = await answer;
        fake.replayed.push({ method: m.method, params: m.params, reply: got?.result ?? got ?? null });
        continue;
      }
      if (m.id !== undefined && live.has(m.id)) {
        const id = liveOf(m.id);
        const turn = child.turn;
        if (turn) turn.ids = turn.ids.filter((x) => x !== id);
        if (m.error) child.refuse(id, m.error.code, m.error.message, m.error.data); else child.answer(id, m.result);
        inflight -= 1;
        if (inflight === 0) { child.turn = null; break; }
      }
    }
    // What agy said after the answer (a title, the commands): up to the client's next line.
    for (i += 1; i < rows.length && !child.exited; i++) {
      const r = rows[i];
      if (r.dir === 'out') break;
      if (r.dir === 'in' && r.msg?.method === 'session/update') child.update(r.msg.params.update, sid);
    }
  }
}

/** The kinds of every line agy's side of a recording wrote, for a quick look in a test failure. */
export const shape = (name) => rowsOf(name).map((r) => (r.msg ? `${r.dir} ${r.msg.method ?? (r.msg.error ? 'error' : 'result')} ${isPlain(r.msg.params?.update) ? r.msg.params.update.sessionUpdate : ''}`.trim() : r.dir));
