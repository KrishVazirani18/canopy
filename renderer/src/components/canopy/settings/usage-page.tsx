import { useEffect, useState, type CSSProperties } from 'react';
import { RefreshCwIcon } from 'lucide-react';
import type { Engine, UsageHistory, UsageHistoryRow, UsageWindow } from '@/lib/api';
import { usageGroups } from '@/lib/agy-rules';
import { useAgyPresent } from '@/lib/antigravity';
import { ENGINE_IDS } from '@/lib/engine-registry';
import { refreshUsage, useUsage, watchUsage } from '@/lib/usage';
import { useUsageHistory, type UsageRange } from '@/lib/usage-history';
import { MAKER, money } from '@/lib/usage-rules';
import { Logo } from '../logo';
import { ProviderLogo } from '../provider-logo';
import { UsageAccountSection } from '../usage-popover';
import { Page, Section, Segmented } from './kit';

const scopes = [
  { value: 'all', label: 'All' },
  { value: 'canopy', ariaLabel: 'Canopy only', label: <span className="inline-flex items-center gap-1 align-middle">
    <span aria-hidden="true"><Logo className="size-4 text-brand" /></span>Only
  </span> },
] as const;
const tabs = [{ value: 'cost', label: 'Cost' }, { value: 'tokens', label: 'Tokens' }, { value: 'limits', label: 'Limits' }] as const;
const bar: Record<Engine, string> = { claude: 'bg-brand', codex: 'bg-foreground/40', antigravity: 'bg-foreground/20' };
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const tokens = (n: number) => `${compact.format(n)} tokens`;
const surface = 'min-h-[19.5rem] rounded-xl border border-hairline bg-card/50 p-5';
const placeholderHeights = [24, 47, 33, 68, 54, 79, 42];
type Metric = 'cost' | 'tokens';
type Totals = Pick<UsageHistoryRow, 'cost' | 'tokens' | 'input' | 'cached' | 'unpriced'>;

function Shimmer({ className, style }: { className: string; style?: CSSProperties }) {
  return <span aria-hidden="true" className={`skeleton-shimmer block rounded-sm ${className}`} style={style} />;
}

function LimitMeterSkeleton({ reset = true }: { reset?: boolean }) {
  return (
    <div aria-hidden="true">
      <div className="flex h-5 items-center justify-between gap-2">
        <Shimmer className="h-3 w-24" />
        <Shimmer className="h-3 w-8" />
      </div>
      <Shimmer className="mt-1.5 h-[3px] w-full" />
      {reset && <div className="mt-1 flex h-4 items-center"><Shimmer className="h-2.5 w-28" /></div>}
    </div>
  );
}

function LimitMeterSkeletons({ windows }: { windows?: UsageWindow[] }) {
  const groups = usageGroups(windows);
  return <>
    <span role="status" className="sr-only">Loading subscription limits…</span>
    {groups.length ? groups.map(({ name, windows: meters }) => {
      const skeletons = meters.map(w => <LimitMeterSkeleton key={w.key} reset={w.resetsAt !== null && w.resetsAt > Date.now()} />);
      return name ? <div key={name}>
        <h4 className="mb-1.5 text-small font-medium text-muted-foreground">{name}</h4>
        <div className="grid grid-cols-2 gap-x-5">{skeletons}</div>
      </div> : skeletons;
    }) : <><LimitMeterSkeleton /><LimitMeterSkeleton /></>}
  </>;
}

function total(rows: UsageHistoryRow[]): Totals {
  const result = { cost: 0, tokens: 0, input: 0, cached: 0, unpriced: 0 };
  for (const row of rows) for (const key of Object.keys(result) as (keyof Totals)[]) result[key] += row[key];
  return result;
}

function dates(asOf: number, count: number) {
  const first = new Date(asOf);
  first.setHours(12, 0, 0, 0);
  first.setDate(first.getDate() - count + 1);
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(first);
    date.setDate(date.getDate() + i);
    const key = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-');
    return { key, label: shortDate.format(date) };
  });
}

const value = (n: number, metric: Metric) => metric === 'cost' ? money(n) : tokens(n);

function HistoryView({ history, scope, count, metric, busy, error }: {
  history: UsageHistory | null; scope: 'all' | 'canopy'; count: number; metric: Metric; busy: boolean; error: boolean;
}) {
  const shownCount = Math.min(count, history?.days ?? count);
  const historyDays = dates(history?.asOf ?? Date.now(), shownCount);
  const days = busy ? dates(Date.now(), count) : historyDays;
  const agyPresent = useAgyPresent();
  const showAgy = agyPresent || !!history?.rows.some(row => row.engine === 'antigravity');
  const engines = ENGINE_IDS.filter(engine => engine !== 'antigravity' || showAgy);
  const rows = history?.rows.filter(row => row.day >= historyDays[0].key && (scope === 'all' || row.canopy)) ?? [];
  const totals = total(rows);
  const grouped = new Map<string, UsageHistoryRow[]>();
  for (const row of rows) {
    const key = `${row.engine}/${row.model}`;
    const known = grouped.get(key);
    if (known) known.push(row);
    else grouped.set(key, [row]);
  }
  const models = [...grouped.values()].map(group => ({ ...total(group), engine: group[0].engine, model: group[0].model }));
  models.sort((a, b) => b[metric] - a[metric] || b.tokens - a.tokens);
  const series = busy ? [] : days.map(day => {
    const values = engines.map(engine => total(rows.filter(row => row.day === day.key && row.engine === engine))[metric]);
    return { ...day, values, sum: values.reduce((sum, n) => sum + n, 0) };
  });
  const peak = Math.max(1, ...series.map(day => day.sum));
  const heading = metric === 'cost' ? 'Estimated API cost' : 'Total tokens';
  const empty = !rows.length;
  const stat = empty || (metric === 'cost' && totals.unpriced > 0 && totals.unpriced === totals.tokens) ? '—' : value(totals[metric], metric);
  const emptyMessage = history ? 'No usage found for this view.' : error ? 'Local usage history could not be loaded.' : 'Restart Canopy to load local usage history.';
  const detail = metric === 'cost'
    ? (totals.unpriced > 0 ? `List-price estimate. ${tokens(totals.unpriced)} have no available price.` : 'List-price estimate. Your provider shows subscription charges.')
    : (totals.input > 0 ? `${Math.round(totals.cached / totals.input * 100)}% of input read from cache.` : 'Input and output tokens recorded in local history.');
  let status = scope === 'canopy' ? 'Includes usage local history can attribute to Canopy.' : showAgy ? 'Antigravity history covers chats run in Canopy.' : '';
  if (history && shownCount < count) status = `Showing the last ${shownCount} days.`;
  if (error) status = history ? `Update failed. Showing the last read (${shownCount} days).` : 'Use Refresh usage to try again.';

  return <>
    <section aria-label={heading} className={`${surface} space-y-4`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-ui font-medium text-muted-foreground">{heading}</h3>
          {busy ? <div className="mt-1 flex h-9 items-center"><Shimmer className="h-6 w-28" /></div>
            : <p title={stat} className="mt-1 truncate text-display font-medium tabular-nums">{stat}</p>}
        </div>
        <ul className="flex max-w-[55%] shrink-0 flex-wrap justify-end gap-x-3 gap-y-1 pt-1 text-small text-muted-foreground">
          {engines.map(engine => <li key={engine} className="flex items-center gap-1.5">
            <span aria-hidden className={`size-2 rounded-sm ${bar[engine]}`} />
            {MAKER[engine]}
          </li>)}
        </ul>
      </div>
      <div className="flex h-28 items-end gap-1 border-b border-hairline" aria-label={`Daily ${heading.toLowerCase()}`} aria-busy={busy}>
        {busy ? days.map(({ key }, i) => <Shimmer key={key} className="min-w-0 flex-1 rounded-b-none" style={{ height: `${placeholderHeights[i % placeholderHeights.length]}%` }} />)
          : empty ? <p className="flex h-full items-center text-ui text-muted-foreground">{emptyMessage}</p> :
          series.map(day => <div key={day.key} className="flex h-full min-w-0 flex-1 flex-col justify-end" role="img"
            aria-label={`${day.label}, ${value(day.sum, metric)}`} title={`${day.label} · ${value(day.sum, metric)}`}>
            {engines.map((engine, i) => <span key={engine} className={`block w-full ${bar[engine]}`} style={{ height: `${day.values[i] / peak * 100}%` }} />)}
          </div>)}
      </div>
      <div className="flex items-center justify-between gap-3 text-small text-muted-foreground tabular-nums">
        <span>{days[0].label}</span>
        <span>{days[days.length - 1].label}</span>
      </div>
      <div className="text-small text-faint">
        {busy ? <div className="flex h-[1lh] items-center"><Shimmer className="h-2.5 w-60 max-w-full" /></div> : <p>{detail}</p>}
        <p className="min-h-[1lh]" role="status">{busy ? <span className="sr-only">Loading {count} days of usage…</span> : status}</p>
      </div>
    </section>
    <Section title="By model">
      {busy ? Array.from({ length: history ? Math.max(models.length, 1) : 2 }, (_, i) => <div key={i} aria-hidden="true" className="flex h-11 items-center gap-3 px-4">
        <Shimmer className="size-4 shrink-0 rounded-full" />
        <Shimmer className="h-3 w-28 max-w-[45%]" />
        <Shimmer className="ml-auto h-3 w-12" />
      </div>) : empty ? <p className="flex min-h-11 items-center px-4 text-ui text-muted-foreground">No model usage for this view.</p>
        : models.map(model => <div key={`${model.engine}/${model.model}`} className="flex min-h-11 items-center gap-3 px-4 py-2 text-ui">
        <ProviderLogo engine={model.engine} size={17} />
        <span className="min-w-0 flex-1 truncate" title={model.model}>{model.model}</span>
        <span className="shrink-0 text-muted-foreground tabular-nums">{metric === 'cost' && model.unpriced > 0 && model.unpriced === model.tokens ? 'Unpriced' : value(model[metric], metric)}</span>
      </div>)}
    </Section>
  </>;
}

export function UsagePage() {
  const [scope, setScope] = useState<'all' | 'canopy'>('all');
  const [tab, setTab] = useState<Metric | 'limits'>('cost');
  const [count, setCount] = useState<UsageRange>(7);
  const [limitRefresh, setLimitRefresh] = useState<'starting' | 'reading' | null>(null);
  const usage = useUsage();
  const isLimits = tab === 'limits';
  const report = useUsageHistory(count, !isLimits);
  useEffect(watchUsage, []);

  const refreshingLimits = limitRefresh !== null;
  const readingLimits = usage?.sections.some(s => s.shape === 'plan' && s.loading) ?? false;
  useEffect(() => {
    // The refresh IPC starts the checks. Usage updates announce when the meters have finished loading.
    if (limitRefresh === 'reading' && !readingLimits) setLimitRefresh(null);
  }, [limitRefresh, readingLimits]);
  const canRefresh = isLimits ? !refreshingLimits && !readingLimits : report.available && !report.loading && !report.reading;
  const refresh = () => {
    if (isLimits) {
      setLimitRefresh('starting');
      void refreshUsage().finally(() => setLimitRefresh('reading'));
    } else report.refresh();
  };
  const limits = usage?.sections.filter(s => s.shape === 'plan') ?? [];
  return <Page title="Usage" stableScroll actions={
    <button type="button" aria-label="Refresh usage" onClick={refresh} disabled={!canRefresh}
      className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50">
      <RefreshCwIcon className="size-3.5" />
    </button>
  } toolbar={<div className="flex w-full flex-wrap items-center justify-between gap-2">
    <Segmented label="Usage view" value={tab} options={[...tabs]} onChange={setTab} />
    <div className="flex shrink-0 items-center gap-2">
      <Segmented label="Usage scope" value={scope} options={[...scopes]} onChange={setScope} disabled={isLimits} />
      <select aria-label="Date range" value={count} disabled={isLimits} onChange={e => setCount(e.target.value === '30' ? 30 : 7)}
        className="h-8 w-28 rounded-md border border-hairline bg-card px-2 text-small text-foreground disabled:opacity-55">
        <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option>
      </select>
    </div>
  </div>}>
    {tab === 'limits' ? <section aria-label="Subscription limits" className={surface}>
      <h3 className="text-ui font-medium text-muted-foreground">Subscription limits</h3>
      <p className="mt-1 text-small text-faint">Limits apply to your accounts across apps.</p>
      <div className="mt-3 border-t border-hairline">
        {limits.length ? limits.map(s => <UsageAccountSection key={`${s.engine}:${s.account.id}`} s={s} now={Date.now()} refresh={refreshUsage}
          loading={refreshingLimits || (s.at === null && !s.error) ? <LimitMeterSkeletons windows={s.windows} /> : undefined} />)
          : refreshingLimits || !usage || usage.checking ? <div className="space-y-3 py-3.5">
            <div aria-hidden="true" className="flex items-start gap-1.5">
              <Shimmer className="size-5 rounded-full" />
              <div className="space-y-1.5 pt-1"><Shimmer className="h-3 w-16" /><Shimmer className="h-2.5 w-24" /></div>
            </div>
            <LimitMeterSkeletons />
          </div> : <p className="py-4 text-ui text-muted-foreground">No subscription limits are available for the current accounts.</p>}
      </div>
    </section> : <HistoryView history={report.history} scope={scope} count={count} metric={tab} busy={report.loading || report.refreshing} error={report.error} />}
  </Page>;
}
