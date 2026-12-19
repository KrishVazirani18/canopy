// The Usage tab's words: how a window, an amount, a moment and an account read. What is shown is decided in main
// (src/core/usage.mjs); this file only says it. Plain TypeScript whose one run-time import (the engine registry) is
// written with its `.ts` ending, so node runs it as it is: the rules are tested without a window
// (src/core/test/unit/usage-rules.test.mjs).
//
// `locale` is there for the tests; the window leaves it out and gets the Mac's own.
import type { Engine, UsageSection } from './api';
import { ENGINES, ENGINE_IDS, toolName } from './engine-registry.ts';
import { platform, systemWords, type Platform } from './platform.ts';

/** What each maker's section is called. */
export const MAKER = Object.fromEntries(ENGINE_IDS.map((e) => [e, ENGINES[e].short])) as Record<Engine, string>;
/** A window this full is drawn in amber: the same line main uses for "near a limit". */
export const HOT = 90;

const DAY = 86_400_000;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------- a window ----------

/** "34%", and "<1%" for a window that has only just been touched. */
export const percentText = (p: number) => `${p > 0 && p < 1 ? '<1' : Math.round(Math.min(100, Math.max(0, p)))}%`;
/** The bar's width in percent: never so thin it disappears. */
export const barWidth = (p: number) => Math.max(1.5, Math.min(100, p));
/** Amber: at 90% or more, as far as is known. A window whose reset time has passed has started over since it was
 *  read, so its old number is drawn plainly until the next read. */
export const isHot = (w: { percent: number; resetsAt: number | null }, now: number) => w.percent >= HOT && !(w.resetsAt !== null && w.resetsAt <= now);

/** "Resets 3:40 PM" today, "Resets Sat 11:00 PM" this week, "Resets Nov 30" further off. Empty when not known or already past. */
export function resetText(resetsAt: number | null | undefined, now: number, locale?: string): string {
  if (typeof resetsAt !== 'number' || !(resetsAt > now)) return '';
  const d = new Date(resetsAt);
  const time = d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === new Date(now).toDateString()) return `Resets ${time}`;
  // Six days out a weekday still means one day; at seven it would read as today.
  if (resetsAt - now < 6 * DAY) return `Resets ${d.toLocaleDateString(locale, { weekday: 'short' })} ${time}`;
  return `Resets ${d.toLocaleDateString(locale, { month: 'short', day: 'numeric' })}`;
}

/** How old the numbers are: "Updated just now", "Updated 3 min ago", "Updated 2 hr ago", then the date. */
export function ageText(at: number, now: number, locale?: string): string {
  const s = Math.max(0, now - at) / 1000;
  if (s < 60) return 'Updated just now';
  if (s < 3600) return `Updated ${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `Updated ${Math.floor(s / 3600)} hr ago`;
  return `Updated ${new Date(at).toLocaleDateString(locale, { month: 'short', day: 'numeric' })}`;
}

// ---------- an amount ----------

/** Dollars, written as Home writes today's cost: with one account the two numbers are the same, and read the same. */
export const money = (n: number) => `$${n < 1000 ? n.toFixed(2) : Math.round(n).toLocaleString()}`;

/** "950 tokens", "12.3k tokens", "1.2M tokens": the context meter's short numbers. */
export function tokenText(n: number): string {
  const v = Math.max(0, Math.round(n));
  const millions = v >= 999_500; // from here "k" would round up to a thousand of them
  const short = millions ? `${+(v / 1e6).toFixed(v % 1e6 ? 1 : 0)}M` : v >= 1000 ? `${(v / 1000).toFixed(v >= 1e5 ? 0 : 1)}k` : `${v}`;
  return `${short} ${v === 1 ? 'token' : 'tokens'}`;
}

/** A cost cell and the token detail shown on hover when some usage has no price. */
export function spendAmount(dollars: number, unpriced = 0): { label: string; detail?: string } {
  if (unpriced <= 0) return { label: money(dollars) };
  return { label: dollars > 0 ? money(dollars) : 'Price unknown', detail: `${tokenText(unpriced)} excluded because the price is unknown` };
}

/** The line under the cost table for an Antigravity account on a Google Cloud project, which has no limits; else null. */
export function spendNote(sections: UsageSection[]): string | null {
  return sections.some((s) => s.engine === 'antigravity' && s.account.via === 'cloud')
    ? `${ENGINES.antigravity.short} is billed through your Google Cloud project, so there are no limits.` : null;
}

function currency(n: number, code: string, locale?: string): string {
  try { return new Intl.NumberFormat(locale, { style: 'currency', currency: code }).format(n); }
  catch { return `${n.toFixed(2)} ${code}`; }
}

/** Extra usage on a plan, in a few words: "Off", "On", "$12.34 of $50.00", "$2.50 spent", or how full when no amount is known. */
export function extraText(e: NonNullable<UsageSection['extra']>, locale?: string): string {
  if (!e.enabled) return 'Off';
  if (e.used !== null && e.limit !== null) return `${currency(e.used, e.currency, locale)} of ${currency(e.limit, e.currency, locale)}`;
  if (e.used !== null) return `${currency(e.used, e.currency, locale)} spent`;
  if (e.percent !== null) return `${percentText(e.percent)} used`;
  return 'On';
}

/** A ChatGPT plan's credits as Codex words them: "Unlimited", or the balance as it came. Null when there is nothing to say. */
export function creditsText(c: NonNullable<UsageSection['credits']>): string | null {
  return c.unlimited ? 'Unlimited' : c.balance;
}

// ---------- an account ----------

const PLANS: Record<string, string> = { free: 'Free', pro: 'Pro', max: 'Max', team: 'Team', enterprise: 'Enterprise' };
// What in the environment can supply a Claude login without being a cloud provider.
const OWN_KEYS = ['ANTHROPIC_API_KEY', 'apiKeyHelper', 'token'];
// Each part of a line starts with a capital, as a row's second line does in Settings (accounts.ts `accountLine`).
// A pasted key that can't be read is the Keychain's on a Mac and Windows' own lock elsewhere (lib/platform.ts).
const problem = (state: string, p: Platform): string | undefined => (state === 'locked' ? systemWords(p).keyLocked : PROBLEM[state]);
const PROBLEM: Record<string, string> = {
  'signed-out': 'Signed out', expired: 'Signed out', mismatch: 'Using a different login', missing: 'Its folder is missing',
  'invalid-key': 'Key no longer works',
};

/** A plan's name. For Claude the plan as usage() names it wins: Claude Code words it differently in different places. */
export function planName(s: UsageSection): string {
  const plan = s.engine === 'claude' ? s.plan ?? s.account.plan : null;
  return plan ? PLANS[plan.toLowerCase()] ?? cap(plan) : s.account.label;
}

/** The line under the maker's name: which account this is, and how it is paid for or what is wrong with it. */
export function accountLine(s: UsageSection, p: Platform = platform()): string {
  const a = s.account;
  // Antigravity signed out: nobody is signed in, so there is no account to name (its label is the plan it had).
  if (s.shape === 'attention' && s.engine === 'antigravity' && a.kind !== 'key' && (a.state === 'signed-out' || a.state === 'expired')) return 'Not signed in';
  if (s.shape === 'attention') return `${a.label} · ${a.state === 'blocked' ? cap(a.why ?? 'your settings choose the login') : problem(a.state, p) ?? 'Needs attention'}`;
  if (s.shape === 'plan') return [planName(s), a.email].filter(Boolean).join(' · ');
  if (a.engine === 'antigravity' && a.via === 'cloud') return [a.label, a.project, 'Pay as you go'].filter(Boolean).join(' · ');
  const cloud = a.kind === 'external' && a.engine === 'claude' && !!a.via && !OWN_KEYS.includes(a.via);
  return `${a.label} · ${cloud ? 'Billed by your provider' : 'Billed per use'}`;
}

/** An account that needs you: what to do, or what is in the way. Nothing is read for it until then. */
export function attentionText(s: UsageSection, p: Platform = platform()): string {
  const what = s.account.kind === 'plan' ? 'limits' : 'usage';
  // Antigravity has one login for this Mac, agy's own: signing in is signing agy in, not this account again.
  if (s.engine === 'antigravity' && s.account.kind !== 'key' && (s.account.state === 'signed-out' || s.account.state === 'expired')) return 'Sign in to Antigravity to see its usage.';
  switch (s.account.state) {
    case 'signed-out': case 'expired': return `Sign in again to see this account’s ${what}.`;
    case 'mismatch': return `${toolName(s.engine)} is signed in as someone else, so this account’s ${what} can’t be read.`;
    case 'missing': return `This account’s folder is missing, so its ${what} can’t be read.`;
    case 'locked': return `Its key could not ${systemWords(p).keyRead}, so its ${what} can’t be read.`;
    case 'invalid-key': return `Its key no longer works, so its ${what} can’t be read.`;
    default: return `This account can’t be used right now, so its ${what} can’t be read.`;
  }
}

// ---------- near a limit ----------

/** One line for the window that is nearly full, or full. */
export function nearText(near: NonNullable<UsageSection['near']>): string {
  const full = near.percent >= 100;
  if (near.key === 'five_hour') return full ? 'This session’s limit is reached.' : 'Almost at this session’s limit.';
  if (near.key === 'seven_day') return full ? 'This week’s limit is reached.' : 'Almost at this week’s limit.';
  return full ? `${near.label} is at its limit.` : `${near.label} is almost at its limit.`;
}

/** The button that takes the offer (account-rules.ts `limitOffer`): "Use API key", "Use Console". A key's last four characters stay off the button. */
export function offerLabel(offer: { label: string }): string {
  return `Use ${offer.label.startsWith('API key') ? 'API key' : offer.label}`;
}

/** What is said once the offer is taken: new chats move, the open ones stay where they are. */
export function switchedText(offer: { label: string }): { title: string; description: string } {
  const name = offer.label.startsWith('API key') ? 'your API key' : offer.label;
  return { title: `New chats use ${name}`, description: 'Open chats stay on the account they started on.' };
}

// ---------- Home's "today" ----------

/** What Home's Today line says the day used up, per account in use. A plan's chats are not charged one by one, so a
 *  dollar figure there only frightens: they read as how full the plan is (the week, else the window there is). An
 *  account billed per use reads in dollars, Canopy's own count for today. `plans` empty and `spend` null when nothing
 *  is known yet; then the line says neither, rather than guessing. `dollars`: every account in use is billed per use,
 *  so the day's whole cost is the bill and reads as before. */
export type DayUse = { plans: { engine: Engine; percent: number; what: string }[]; spend: number | null; dollars: boolean };

const weekly = (w: { key: string; label: string }) => w.key === 'seven_day' || w.key === 'secondary' || w.label === 'This week';
/** "this week’s limit", "the current session’s limit", "the 30-day window’s limit". */
const limitName = (w: { key: string; label: string }) =>
  weekly(w) ? 'this week’s limit' : w.key === 'five_hour' || w.label === 'Current session' ? 'this session’s limit' : `the ${w.label.charAt(0).toLowerCase()}${w.label.slice(1)}’s limit`;

export function dayUse(sections: UsageSection[] | null | undefined): DayUse {
  const shown = (sections ?? []).filter((s) => s.shape !== 'attention');
  const plans: DayUse['plans'] = [];
  let spend: number | null = null;
  for (const s of shown) {
    if (s.shape === 'plan') {
      const ws = s.windows ?? [];
      const w = ws.find(weekly) ?? ws[0];
      if (w) plans.push({ engine: s.engine, percent: w.percent, what: limitName(w) });
    } else if (s.count) spend = (spend ?? 0) + s.count.today;
  }
  return { plans, spend, dollars: shown.length > 0 && shown.every((s) => s.shape === 'spend') };
}

/** The plan half of the line: "Claude is at 34% of this week’s limit", "… and Codex at 12% of this week’s limit". */
export function planText(plans: DayUse['plans']): string {
  return plans.map((p, i) => `${MAKER[p.engine]} ${i ? 'at' : 'is at'} ${percentText(p.percent)} of ${p.what}`).join(' and ');
}
