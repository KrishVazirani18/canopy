// One anonymous request for the whole price sheet. No chat, model, usage or account information leaves the Mac.
const TIERS = new Map([
  ['### Standard pricing data', 'default'], ['### Fast pricing data', 'priority'],
  ['### Ultrafast pricing data', 'ultrafast'], ['#### Flex', 'flex'],
]);
const SPEEDS = new Set(TIERS.values());
const MODEL = /^gpt-\d+(?:\.\d+)?(?:-[a-z0-9]+)*$/;
const FIELDS = ['input', 'cached', 'write', 'output'];
const HEADERS = ['Short context input', 'Short context cached input', 'Short context 30m write', 'Short context output'];
const cells = (line) => line.slice(1, -1).split('|').map((s) => s.trim());
const valid = (rates) => FIELDS.every((key) => Number.isFinite(rates?.[key]) && rates[key] > 0 && rates[key] <= 10000)
  && rates.cached <= rates.input && rates.write >= rates.input && rates.output >= rates.input;

// Match the named columns, never their positions. Other tables include Batch, audio, and long-context prices.
export function parseCodexPrices(markdown) {
  const rows = new Map(), seen = new Set();
  let tier, columns;
  for (const raw of markdown.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('#')) { tier = TIERS.get(line); columns = null; continue; }
    if (!tier || !line.startsWith('|') || !line.endsWith('|')) { columns = null; continue; }
    const row = cells(line);
    if (row[0] === 'Model') {
      columns = HEADERS.map((h) => row.indexOf(h));
      if (columns.includes(-1)) columns = null;
      continue;
    }
    if (!columns || !MODEL.test(row[0]) || columns.some((i) => row[i] === '-')) continue;
    const rates = {};
    for (const [i, key] of FIELDS.entries()) {
      const value = row[columns[i]];
      if (!/^\$\d+(?:\.\d+)?$/.test(value)) throw new Error('unrecognized token price');
      rates[key] = Number(value.slice(1));
    }
    const id = row[0] + '|' + tier;
    if (!valid(rates) || rows.has(id)) throw new Error('invalid or duplicate price');
    rows.set(id, rates);
    seen.add(tier);
  }
  // Reject an error page or a truncated document, even if its first rows looked plausible.
  if (seen.size !== SPEEDS.size) throw new Error('incomplete price sheet');
  return rows;
}

const HOUR = 3_600_000;
const MAX_BYTES = 512 * 1024;
async function readSheet(fetch, url) {
  const res = await fetch(url, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10000) });
  if (!res.ok || !res.body) throw new Error('price sheet unavailable');
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) throw new Error('price sheet too large');
    chunks.push(chunk);
  }
  return parseCodexPrices(Buffer.concat(chunks).toString('utf8'));
}

// Save only differences from the bundled sheet. A new model fills in already recorded tokens. For an
// existing model, change the rate from the day we first see it, keeping older daily estimates intact.
export function createPriceLookup({ bundled, url, cached, fetch, save, changed, log, now = Date.now }) {
  const history = new Map();
  let checked = 0, retry = 0, pending = null;
  if (cached?.version === 1 && Number.isFinite(cached.at) && cached.at <= now() && Array.isArray(cached.rows)) {
    for (const r of cached.rows) {
      if (!r || typeof r.model !== 'string' || !MODEL.test(r.model) || !SPEEDS.has(r.tier)
        || !Number.isFinite(r.from) || r.from < 0 || r.from > cached.at || !valid(r.rates)) continue;
      const key = r.model + '|' + r.tier;
      if (!history.has(key)) history.set(key, []);
      history.get(key).push(r);
    }
    checked = cached.at;
  }

  function rates(model, tier, at) {
    const row = history.get(model + '|' + tier)?.findLast((r) => r.from <= at);
    return row ? { ...row.rates } : bundled(model, tier, at);
  }

  async function refresh(time) {
    const rows = await readSheet(fetch, url);
    const today = new Date(time).setHours(0, 0, 0, 0);
    let updated = false;
    for (const [key, next] of rows) {
      const [model, tier] = key.split('|');
      const prev = rates(model, tier, time);
      if (prev && FIELDS.every((k) => Math.abs(prev[k] - next[k]) < 1e-9)) continue;
      const list = history.get(key) ?? [];
      const from = prev ? today : 0;
      if (list.at(-1)?.from === from) list.pop();
      list.push({ model, tier, from, rates: next });
      history.set(key, list);
      updated = true;
    }
    checked = time;
    await save({ version: 1, at: checked, rows: [...history.values()].flat() });
    if (updated) changed?.();
  }

  // Never wait on the network to show a cost. Coalesce reads and retry missing rates sooner than known ones.
  return (model, tier, at) => {
    const price = rates(model, tier, at);
    const time = now();
    if (!pending && time >= retry && (!checked || time - checked >= (price ? 6 * HOUR : HOUR / 4))) {
      retry = time + HOUR / 4;
      pending = refresh(time).catch(() => log?.('refresh failed, keeping previous rates')).finally(() => { pending = null; });
    }
    return price;
  };
}
