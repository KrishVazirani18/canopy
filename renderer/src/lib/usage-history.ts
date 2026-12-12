import { useEffect, useSyncExternalStore } from 'react';
import { api, type UsageHistory } from './api';
import { isEngine } from './engine-registry';

export type UsageRange = 7 | 30;
type Report = UsageHistory & { days: UsageRange };
type Reports = Partial<Record<UsageRange, Report>>;
type Request = { pending: 'automatic' | 'manual' | null; failed: boolean };

const CACHE_KEY = 'canopy.usage-history.v2'; // Rebuild older reports to include Antigravity's ledger.
// Main caches scans for ten minutes. Check for stale data while the page is visible and on return to it.
const MAX_AGE = 10 * 60_000;
const CHECK_INTERVAL = 60_000;

function isReport(value: unknown): value is Report {
  if (!value || typeof value !== 'object') return false;
  const { asOf, days, rows } = value as UsageHistory;
  return (days === 7 || days === 30) && Number.isFinite(asOf) && Array.isArray(rows) && rows.every(row =>
    row && typeof row.day === 'string' && typeof row.model === 'string' && typeof row.canopy === 'boolean'
    && isEngine(row.engine)
    && [row.cost, row.tokens, row.input, row.cached, row.unpriced].every(Number.isFinite));
}

function restore(): Reports {
  try {
    const saved = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null');
    const reports: Reports = {};
    for (const range of [7, 30] as const) {
      const report = saved?.[range];
      if (isReport(report) && report.days === range) reports[range] = report;
    }
    return reports;
  } catch { return {}; }
}

let state: { reports: Reports; requests: Partial<Record<UsageRange, Request>> } = { reports: restore(), requests: {} };
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const snapshot = () => state;
const publish = (next: typeof state) => { state = next; for (const fn of listeners) fn(); };

function reportFor(reports: Reports, range: UsageRange) {
  const { 7: short, 30: long } = reports;
  if (range === 30) return long ?? short;
  return short && (!long || short.asOf >= long.asOf) ? short : long;
}

async function readHistory(range: UsageRange, manual = false) {
  const usage = api.usage;
  if (!usage?.history || state.requests[range]?.pending) return;
  const previous = reportFor(state.reports, range);
  if (!manual && previous && previous.days >= range && Date.now() - previous.asOf < MAX_AGE) return;

  publish({ ...state, requests: { ...state.requests, [range]: { pending: manual ? 'manual' : 'automatic', failed: false } } });
  let failed = true;
  try {
    const result = await usage.history(manual, range);
    if (isReport(result) && result.days >= range) {
      failed = false;
      const current = state.reports[result.days];
      if (!current || result.asOf >= current.asOf) {
        const reports = { ...state.reports, [result.days]: result };
        // Store only aggregated usage. A full or unavailable local store still leaves the report in memory.
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(reports)); } catch { /* keep the in-memory cache */ }
        publish({ ...state, reports });
      }
    }
  } catch { /* the last report can still be shown */ }
  publish({ ...state, requests: { ...state.requests, [range]: { pending: null, failed } } });
}

export function useUsageHistory(range: UsageRange, visible: boolean) {
  const { reports, requests } = useSyncExternalStore(subscribe, snapshot);
  const history = reportFor(reports, range) ?? null;
  const request = requests[range];
  const available = typeof api.usage?.history === 'function';
  const loading = available && (history?.days ?? 0) < range && !request?.failed;

  useEffect(() => {
    if (!visible || !available) return;
    const check = () => { if (!document.hidden) void readHistory(range); };
    check();
    const timer = window.setInterval(check, CHECK_INTERVAL);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, [available, range, visible]);

  return {
    history, available,
    loading,
    reading: !!request?.pending,
    refreshing: request?.pending === 'manual',
    error: request?.failed === true,
    refresh: () => { void readHistory(range, true); },
  };
}
