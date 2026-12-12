// Read numeric fields from the tools' local history and return only aggregate usage to the window.
import { realpath } from 'node:fs/promises';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { codexActivity } from './codex-activity.mjs';
import { agyBillingOf, agyCost } from './core/agy-prices.mjs';
import { claudeUsageRecords, dayKey } from './day-activity.mjs';

const MAX_AGE = 10 * 60_000;
const positive = (n) => Number.isFinite(n) && n > 0 ? n : 0;

export async function readUsageHistory({ claudeDirs = [], codexHome, agyTurns = [], canopyIds = {}, chatsDir, days = 7, now = Date.now() }) {
  const first = new Date(now);
  first.setHours(0, 0, 0, 0);
  first.setDate(first.getDate() - days + 1);
  const since = first.getTime();
  const rows = new Map();
  const add = (engine, record, canopy) => {
    if (record.at < since || record.at > now) return;
    const model = typeof record.model === 'string' && record.model && record.model.length < 120 ? record.model : 'Unknown model';
    const day = dayKey(record.at);
    const key = JSON.stringify([day, engine, model, canopy]);
    let total = rows.get(key);
    if (!total) rows.set(key, total = { day, engine, model, canopy, cost: 0, tokens: 0, input: 0, cached: 0, unpriced: 0 });
    const input = positive(record.input), tokens = input + positive(record.output);
    total.cost += positive(record.usd);
    total.tokens += tokens;
    total.input += input;
    total.cached += Math.min(positive(record.cached), input);
    if (record.usd === null) total.unpriced += tokens;
  };
  const claudeIds = new Set(canopyIds.claude), codexIds = new Set(canopyIds.codex);
  const seen = new Set();
  const dirs = new Set(await Promise.all(claudeDirs.filter(Boolean).map((dir) => realpath(dir).catch(() => dir))));
  for (const dir of dirs) for await (const record of claudeUsageRecords(dir, since)) {
    const id = typeof record.id === 'string' ? record.id : `${record.chat}/${record.id}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const entry = String(record.entrypoint ?? '');
    const fromSdk = !entry || /^sdk(?:-|$)/i.test(entry);
    const canopy = fromSdk && (claudeIds.has(record.chat) || !!(chatsDir && record.cwd === chatsDir));
    add('claude', record, canopy);
  }
  const codex = await codexActivity(codexHome, { since, details: true });
  for (const record of codex.costs) add('codex', record, /^canopy(?:[^a-z]|$)/i.test(record.originator ?? '') || codexIds.has(record.chat));
  // The ledger holds Antigravity turns run in Canopy. Use the billing mode recorded on each turn.
  for (const { account, billing, model, to, use } of agyTurns) {
    if (to < since || to > now) continue;
    const [input, cached, written, output] = use.map(positive);
    if (!(input || cached || written || output)) continue;
    add('antigravity', {
      at: to, model, input: input + cached + written, cached, output,
      usd: agyCost(model, use, to, agyBillingOf(account, billing, model)),
    }, true);
  }
  return { rows: [...rows.values()], asOf: now, days };
}

function scanInBackground(options) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { usageHistory: options } });
    worker.once('message', (report) => report?.error ? reject(new Error(report.error)) : resolve(report));
    worker.once('error', reject);
    worker.once('exit', (code) => reject(new Error(`Usage reader exited (${code}).`)));
  });
}

if (!isMainThread && workerData?.usageHistory) {
  readUsageHistory(workerData.usageHistory).then(
    (report) => parentPort.postMessage(report),
    (err) => parentPort.postMessage({ error: err?.message ?? 'Usage read failed.' }),
  );
}

/** Only one scan reads the disk at a time. The small report is cached briefly. */
export function usageHistoryReader(options) {
  let queue = Promise.resolve();
  const reports = new Map(), pending = new Map();
  return (refresh = false, count = 7) => {
    const days = count === 30 ? 30 : 7;
    const shared = pending.get(days) ?? pending.get(30);
    if (shared) return shared;
    const recent = [reports.get(days), reports.get(30)].find(result => result && Date.now() - result.savedAt < MAX_AGE);
    if (!refresh && recent) return Promise.resolve(recent.report);
    const job = queue.then(async () => {
      const report = await scanInBackground({ ...(await options()), days });
      reports.set(days, { report, savedAt: Date.now() });
      return report;
    }).finally(() => pending.delete(days));
    queue = job.catch(() => {});
    pending.set(days, job);
    return job;
  };
}
