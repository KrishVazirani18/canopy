// Saved Codex turns and model usage for Home and the chat inspector. A compaction changes the context, but
// leaves the turn and request records in the rollout. Keep just their timestamps and usage, never the chat text.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { StringDecoder } from 'node:string_decoder';
import { createZstdDecompress } from 'node:zlib';
import { codexCost } from './core/codex-prices.mjs';
import { codexRollouts } from './core/codex-rollouts.mjs';

const TEMP = /^\/(?:private|tmp|var\/folders)(?:\/|$)/;
const INTERESTING = /"type"\s*:\s*"(session_meta|turn_context|token_usage_record|task_started|turn_started|task_complete|turn_complete|turn_aborted|token_count|thread_settings_applied)"/;
const START = new Set(['task_started', 'turn_started']);
const END = new Set(['task_complete', 'turn_complete', 'turn_aborted']);
const MAX_FILES = 512;
const cache = new Map();
const inFlight = new Map();
const count = (n) => Number.isFinite(n) && n > 0 ? n : 0;

function tally(model, tier, usage) {
  const cached = count(usage.cached_input_tokens), written = count(usage.cache_write_input_tokens);
  const input = count(usage.input_tokens), output = count(usage.output_tokens);
  return { model, tier, cached, written, input, output };
}

function parseLine(s, line) {
  if (!INTERESTING.test(line.slice(0, 200))) return;
  let r; try { r = JSON.parse(line); } catch { return; }
  const p = r?.payload, at = Date.parse(r?.timestamp);
  if (!p || !Number.isFinite(at)) return;
  if (r.type === 'session_meta') {
    const parent = p.source?.subagent?.thread_spawn?.parent_thread_id;
    if (typeof p.cwd === 'string' && TEMP.test(p.cwd) || /claude/i.test(p.originator ?? '')
      || ((p.thread_source === 'subagent' || !!p.source?.subagent) && !parent)) s.skip = true;
    s.chat = parent ?? p.id ?? s.chat;
    s.provider = p.model_provider ?? s.provider;
    s.originator = typeof p.originator === 'string' ? p.originator : '';
    return;
  }
  if (r.type === 'turn_context') {
    s.model = p.model ?? s.model;
    s.lastTurn = { at, model: s.model, effort: p.effort, tier: p.service_tier ?? s.tier };
    if ('service_tier' in p) s.tier = p.service_tier;
    return;
  }
  if (r.type === 'event_msg') {
    if (p.type === 'thread_settings_applied') {
      const settings = p.thread_settings ?? {};
      s.model = settings.model ?? s.model;
      s.provider = settings.model_provider_id ?? s.provider;
      if ('service_tier' in settings) s.tier = settings.service_tier;
      return;
    }
    if (START.has(p.type)) {
      s.active = p.turn_id ?? String(at);
      s.starts.set(s.active, at);
      return;
    }
    if (END.has(p.type)) {
      const id = p.turn_id ?? s.active ?? String(at);
      const from = s.starts.get(id) ?? (Number.isFinite(p.duration_ms) ? at - p.duration_ms : at);
      if (at > from) s.runs.set(id, { from, to: at });
      s.starts.delete(id);
      if (id === s.active) s.active = null;
      return;
    }
  }
  if (s.provider && s.provider !== 'openai') return;
  if (r.type === 'token_usage_record' && p.usage && p.response_id) {
    const turn = p.turn_id ?? s.active;
    s.requests.set(p.response_id, { ...tally(p.model ?? s.model, s.tier, p.usage), at, turn });
  } else if (r.type === 'event_msg' && p.type === 'token_count' && p.info?.last_token_usage) {
    const { last_token_usage: last, total_token_usage: total } = p.info;
    const signature = total && JSON.stringify(total);
    if (signature && signature === s.lastTotal) return; // repeated status updates, with no new request
    s.lastTotal = signature;
    s.legacy.set(String(at), { ...tally(s.model, s.tier, last), at, turn: s.active });
  }
}

async function readRollout({ file, id, zst }, st) {
  let s = cache.get(file);
  if (s?.size === st.size && s.mtime === st.mtimeMs && s.ino === st.ino) return s;
  if (!s || s.size >= st.size || s.ino !== st.ino || zst) {
    s = { size: 0, pos: 0, ino: st.ino, chat: id, starts: new Map(), runs: new Map(), requests: new Map(), legacy: new Map() };
  }
  if (st.size && !s.skip) {
    const input = createReadStream(file, { start: s.pos, end: st.size - 1 });
    const unzip = zst ? createZstdDecompress() : null;
    if (unzip) input.on('error', (err) => unzip.destroy(err)).pipe(unzip);
    const decoder = new StringDecoder('utf8');
    let rest = '';
    try {
      for await (const chunk of unzip ?? input) {
        const lines = (rest + decoder.write(chunk)).split('\n');
        rest = lines.pop() ?? '';
        for (const line of lines) {
          parseLine(s, line);
          if (s.skip) break;
          // The writer may be midway through a row. Resume from after the last complete newline.
          s.pos += Buffer.byteLength(line) + 1;
        }
        if (s.skip) break;
      }
      if (zst && rest && !s.skip) parseLine(s, rest);
    } finally { input.destroy(); unzip?.destroy(); }
  }
  s.size = st.size;
  s.mtime = st.mtimeMs;
  cache.delete(file);
  cache.set(file, s);
  if (cache.size > MAX_FILES) cache.delete(cache.keys().next().value);
  return s;
}

async function read(source, since) {
  const key = source.file;
  try {
    if (inFlight.has(key)) await inFlight.get(key);
    const st = await stat(key);
    if (st.mtimeMs < since) return null;
    if (inFlight.has(key)) return await inFlight.get(key);
    const pending = readRollout(source, st);
    inFlight.set(key, pending);
    try { return await pending; } finally { inFlight.delete(key); }
  } catch { cache.delete(key); return null; }
}

/** The time spans and priced requests in saved Codex chats. A single chat can span multiple rollout files. */
export async function codexActivity(home, { since = 0, thread = null, details = false } = {}) {
  const runs = new Map(), costs = new Map();
  for await (const source of codexRollouts(home, { thread })) {
    const s = await read(source, since);
    if (!s || s.skip) continue;
    for (const [id, run] of s.runs) if (run.to >= since) runs.set(`${s.chat}/${id}`, { chat: s.chat, ...run });
    const recorded = new Set([...s.requests.values()].map((c) => c.turn));
    // Cache token counts, so a price discovered after this file was read also applies to unchanged rollouts.
    const record = ({ model, tier, input, cached, written, output, at, turn }) => {
      const usd = codexCost(model, tier, [Math.max(0, input - cached - written), cached, written, output], at);
      const cost = { chat: s.chat, usd, at, turn };
      return details ? { ...cost, originator: s.originator, model, cached, input, output } : cost;
    };
    for (const [id, c] of s.requests) if (c.at >= since) costs.set(`${s.chat}/${id}`, record(c));
    for (const [id, c] of s.legacy) {
      if (c.at >= since && !recorded.has(c.turn)) costs.set(`${s.chat}/${id}`, record(c));
    }
  }
  return { runs: [...runs.values()], costs: [...costs.values()] };
}

// Chats predating per-chat choices: use the last actual turn, never a later settings echo from opening a thread.
export async function lastCodexPicks(home, thread) {
  if (!thread) return null;
  let last;
  for await (const source of codexRollouts(home, { thread })) {
    const s = await read(source, 0);
    if (s?.chat === thread && s.lastTurn && (!last || s.lastTurn.at > last.at)) last = s.lastTurn;
  }
  if (!last) return null;
  return { model: last.model, effort: last.effort, ...(typeof last.tier === 'string' && { fast: last.tier === 'priority' }) };
}
