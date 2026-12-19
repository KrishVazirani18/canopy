// Session controls that live in the composer's bottom row: model, effort, fast, mode.
//
// A chat belongs to one maker for life (store `meta.engine`), and the chip shows the model, effort
// and bolt. The menu it opens is model-menu.tsx: Favorites, provider browsing, search, and effort and Fast. Picking a
// model of the same maker switches the chat, live. Picking the other maker's saves the pick and asks the window for
// a chat of that maker in the same folder ('canopy:other-maker'): a chat that has not started changes in place, a
// started one is moved there (lib/move.ts): the new chat carries on from it, and the old one stays as it was.
// Effort is one scale for both makers, and a model shows only the stops it offers (lib/models.ts). Each chat
// keeps its own effort and speed. The defaults in lib/choices.ts seed new chats.
import { Fragment, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { CheckIcon, ChevronDownIcon } from 'lucide-react';
import { Popover } from 'radix-ui';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Kbd } from '@/components/ui/kbd';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { EffortFast, ModelMenu } from './model-menu';
import { ApprovalIcon, AutoModeIcon, EditPermissionIcon, FullAccessIcon, PlanModeIcon } from './permission-icons';
import type { ClaudeModel, Engine } from '@/lib/api';
import { choices, startOn, type CodexChoices } from '@/lib/choices';
import { ENGINES } from '@/lib/engine-registry';
import { effortAccent, effortName, effortStops, keepEffort, restingEffort } from '@/lib/engine-rules';
import { useAccounts } from '@/lib/accounts';
import { planLimitLines } from '@/lib/limits';
import { chatLabel, chatRow, claudeRows, loadModels, savePicks } from '@/lib/engines';
import { allModels, chatModel, chosenLevel, effortSettings, effortSlider, engineMaker, pickValue, useAllModels, useChoices, type Effort, type Model, type Picks } from '@/lib/models';
import { MOVE_BUSY } from '@/lib/move-rules';
import { canMove, modelLabel as rowLabel, moveChat } from '@/lib/move';
import { store as mainStore, useStore, type Store } from '@/lib/store';
import { feature } from '@/lib/telemetry';
import { usePane } from '@/lib/pane';
import { notePlanMode } from '@/lib/plan';
import { ui } from '@/lib/ui';
import { cn } from '@/lib/utils';

// Colours never tween (design spec §1.4): no transition, and focus comes from the global :focus-visible rule.
const chip = 'chip flex h-8 select-none items-center gap-1.5 rounded-full text-ui whitespace-nowrap text-muted-foreground hover:bg-accent hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground';

// Vocabulary follows Claude Code. Menu label, chip label and a one-line hint per mode.
export const MODES = [
  { value: 'default', label: 'Ask Before Edits', hint: 'You approve every edit and command', icon: ApprovalIcon },
  { value: 'acceptEdits', label: 'Accept Edits', hint: 'Edits apply, commands still ask', icon: EditPermissionIcon },
  { value: 'plan', label: 'Plan Mode', hint: 'Plans first, changes nothing yet', icon: PlanModeIcon },
  { value: 'auto', label: 'Auto Mode', hint: 'Safe actions run, risky ones ask', icon: AutoModeIcon },
  { value: 'bypassPermissions', label: 'Full Access', hint: 'Everything runs without asking', icon: FullAccessIcon },
];
const shortMode: Record<string, string> = { default: 'Ask', acceptEdits: 'Accept Edits', plan: 'Plan', auto: 'Auto', bypassPermissions: 'Full Access' };
const EFFORT_LABEL: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra High', max: 'Max' };
const FAST_REASONS: Record<string, string> = {
  free: 'Not on your plan', preference: 'Off in Claude Code settings', extra_usage_disabled: 'Needs extra usage', network_error: 'Couldn’t check',
  not_first_party: 'Not on this provider', disabled_by_env: 'Off by environment variable', model_not_allowed: 'Not on this model',
  pending: 'Checking…', // shown as a spinner, never as text
  unknown: 'Unavailable',
};

/** Fast: a split bolt, cut in two with a gap like the gaps between the Canopy mark's tiers. */
export function Bolt({ className }: { className?: string }) {
  return (
    <svg viewBox="4 1 16 30" fill="currentColor" className={className} aria-hidden>
      <path d="M17 1.5 H11.5 Q10.6 1.5 10.2 2.3 L5.6 11.6 Q5.2 12.5 6.2 12.5 H10.4 Z" />
      <path d="M5.4 14 H17.8 Q18.8 14 18.2 14.9 L9.4 29.6 Q8.8 30.6 8.9 29.4 L10.6 19.2 H6.2 Q5 19.2 5.5 18.1 Z" />
    </svg>
  );
}

/** Code Mode: a pair of braces, in the bolt's rounded hand. */
export function Braces({ className }: { className?: string }) {
  return (
    <svg viewBox="1 1 22 22" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M9 3.5 H8.2 Q5.6 3.5 5.6 6.1 V9.4 Q5.6 12 3 12 Q5.6 12 5.6 14.6 V17.9 Q5.6 20.5 8.2 20.5 H9" />
      <path d="M15 3.5 H15.8 Q18.4 3.5 18.4 6.1 V9.4 Q18.4 12 21 12 Q18.4 12 18.4 14.6 V17.9 Q18.4 20.5 15.8 20.5 H15" />
    </svg>
  );
}

/** Permission mode for a chat (the main one unless a pane's store is given). */
/** You picked a mode (the menu, the palette, a command, the shortcut). Its card shows for this one (composer.tsx). */
export function setMode(v: string, store: Store = mainStore) {
  const from = store.meta.mode;
  notePlanMode(store, from, v); // entering Plan remembers where from: Build it goes back there
  store.setMeta({ mode: v }); store.set('permissionMode', v);
  if (from !== v) { feature('mode_changed'); window.dispatchEvent(new CustomEvent('canopy:mode-picked', { detail: { store, mode: v } })); }
}

// A Claude chat on a model the picker does not list (a name typed after /model) still has Claude Code's six effort
// stops. This is the lists' own stand-in row for "Claude, whichever model": it lends the slider those stops.
const ANY_CLAUDE = allModels([], [])[0];

type ModelInfo = ClaudeModel;
// "Opus 5.5 · Best for…" → "Opus 5.5"; "Use the default model (currently Opus 5.5) · …" → "Opus 5.5"
const shortName = (m: ModelInfo) => {
  const d = m.description ?? '';
  const cur = d.match(/currently ([^)]+)\)/);
  if (cur) return cur[1];
  const first = d.split(' · ')[0];
  return first && first.length < 24 ? first : (m.displayName ?? m.value);
};
// A row pinned to one release, read as the alias that follows its family: "claude-fable-5-2[1m]" → "fable[1m]". The
// picker can hold the pinned row for a moment before upkeep swaps it for the alias a chat was told (lib/upkeep.ts).
const aliasOf = (value: string) => { const m = /^claude-([a-z]+)-\d+(?:-\d{1,2})?(?:-\d{8})?(\[1m\])?$/.exec(value); return m ? m[1] + (m[2] ?? '') : null; };
export function modelLabel(meta: ReturnType<typeof useStore>['meta'], chosen?: string) {
  const models = claudeRows(meta);
  if (chosen) {
    const m = models.find((x) => x.value === chosen) ?? models.find((x) => aliasOf(x.value) === chosen);
    if (m) return shortName(m);
    if (!meta.model) return chosen.replace(/\[1m\]$/, '');
  }
  if (meta.model) { const m = models.find((x) => x.resolvedModel === meta.model && x.value !== 'default') ?? models.find((x) => x.resolvedModel === meta.model); if (m) return shortName(m); }
  const def = models.find((x) => x.value === 'default');
  if (def) return shortName(def);
  // Another maker's chat (OpenAI's) says nothing about which Claude model is the default.
  return meta.model && meta.engine === 'claude' ? meta.model.replace(/^claude-/, '') : 'Default';
}
// The title and composer read the same session, including while another pane changes the defaults.
export function chatRuns(meta: ReturnType<typeof useStore>['meta']): { model: string; effort: string | null; accent: boolean } {
  if (ENGINES[meta.engine]?.picks) {
    const row = chatRow(meta.engine, meta);
    const level = keepEffort(row, meta.effortPref) ?? restingEffort(row, meta.effort);
    return { model: chatLabel(meta.engine, meta, meta.pick), effort: level ? effortName(level) : null, accent: !!level && level === effortAccent(effortStops(row)) };
  }
  return { model: modelLabel(meta, meta.pick ?? undefined), effort: meta.ultracode ? 'Ultra' : EFFORT_LABEL[meta.effortPref || 'high'] ?? 'High', accent: !!meta.ultracode };
}

export function Controls({ part }: { part: 'model' | 'mode' }) {
  const store = useStore();
  const { meta } = store;
  const { focused } = usePane(); // slash commands drive only the focused pane's controls
  useChoices();
  const listed = !!ENGINES[meta.engine]?.picks;
  const ultra = !!meta.ultracode;
  const mine = { model: meta.pick ?? undefined, effort: meta.effortPref ?? undefined, fast: meta.fastPref ?? undefined };
  const row = listed ? chatRow(meta.engine, meta) : null;
  const all = useAllModels(meta);
  const picks: Picks = listed ? { ...choices, [meta.engine]: mine } : { ...choices, ...mine, ultracode: ultra };
  const active = chatModel(all, meta, picks);
  const tuned = active ?? (listed ? null : ANY_CLAUDE);
  // Where the slider sits. An OpenAI or Google chat says what it runs with; a Claude chat does not, and rests on High.
  const slider = effortSlider(tuned, picks, listed ? meta.effort : null);

  useEffect(() => {
    const f = meta.settingFailed;
    // Claude Code can't run Code Mode here: don't carry the choice into every new chat.
    if (f?.key === 'codeMode' && !f.value) choices.codeMode = false;
  }, [meta.settingFailed]);

  const mode = MODES.find((m) => m.value === (meta.mode ?? 'default')) ?? MODES[0];
  const risky = mode.value === 'bypassPermissions' || mode.value === 'auto';
  // The toggle is your choice, never Claude Code's per-request report (which says off/cooldown when Fast briefly
  // can't serve, and used to flip the toggle under you). The bolt dims while Fast is paused or blocked.
  // An OpenAI chat: on is the faster tier, off is standard, and unset is your own Codex setting (which may already be
  // a fast one: then the chat says so and the bolt is lit). A model with no faster tier has no Fast to turn on.
  // Fast and the bolt are hidden on a model without it. Your choice is kept for when you switch back.
  // A Claude chat: the model it is on (your pick, else what it runs, else the default) and whether Claude Code says
  // it has Fast (`Model.fast`, lib/model-rules.ts); a pick the picker does not list by name is read by what the chat
  // reports. An OpenAI chat: what Codex says of the model.
  const onModel = listed ? active : active ?? chatModel(all, meta, { ...picks, model: undefined });
  // Codex's rows say when a model has no faster tier; any other maker's has one only when its row says so.
  const listedNoFast = listed && (meta.engine === 'codex' ? row?.supportsFastMode === false : row?.supportsFastMode !== true);
  const noFast = listedNoFast || (!listed && !!onModel && !onModel.fast);
  const fastOn = listed
    ? !listedNoFast && (meta.fastPref ?? meta.fastState === 'on')
    : meta.fastPref ?? (meta.fastState === 'on' || meta.fastState === 'cooldown');
  const fastShown = fastOn && !noFast;
  const fastPaused = fastOn && (meta.fastState === 'cooldown' || (meta.fastState === 'off' && !!meta.fastReason && meta.fastReason !== 'sdk_opt_in_required'));
  const fastPending = meta.fastReason === 'pending';
  const fastBlocked = meta.fastReason && meta.fastReason !== 'sdk_opt_in_required' ? FAST_REASONS[meta.fastReason] ?? meta.fastReason : null;
  const fastTitle = noFast ? `Fast isn't available for ${onModel?.label ?? 'this model'}`
    : fastBlocked && !fastOn ? fastBlocked : fastOn ? 'Fast mode is on' : 'Faster replies, same model';

  // Code Mode is on by default and lives in Settings, not here; /codemode still toggles it through this control.
  // The switch is your choice for new chats. A chat that has started keeps the tools it started with (a tool that
  // comes or goes makes Claude re-read the whole chat at full price), so the switch never shows one chat's own state.
  const codeOn = !!choices.codeMode;
  const codeBlocked = codeOn ? null : meta.codeBlocked;

  // Every setter saves the choice for its maker. It reaches this chat only when the chat is that maker's (`live`):
  // Settings can change the other maker's default from inside any chat, and Ultra's orchestration and Code Mode are
  // Claude Code's, never sent to an OpenAI chat.
  const setFast = (next: boolean) => { if (listed) savePicks(meta.engine, { fast: next }); else choices.fast = next; store.setMeta({ fastPref: next }); store.set('fast', next); };
  // The chat is told too: one that has not started yet takes the choice, a started one answers that it keeps its own.
  const setCode = (next: boolean) => { choices.codeMode = next; store.set('codeMode', next); };
  const setClaudeEffort = (v: string, live = !listed) => { choices.effort = v || undefined; if (live) { store.setMeta({ effortPref: v || null }); store.set('effort', v); } };
  const setOwnEffort = (v: string) => { savePicks(meta.engine, { effort: v || undefined }); store.setMeta({ effortPref: v || null }); store.set('effort', v); };
  const pickEffort = (v: string) => (listed ? setOwnEffort(v) : setClaudeEffort(v));
  /** Save a pick for a maker that keeps its own (every one but Claude). Existing chats keep their own picks. */
  const saveOwn = (engine: Engine, patch: CodexChoices) => { savePicks(engine, patch); };
  /** A Claude model, with no word on whose pick it is (upkeep moving a saved pick to its family's newest): saved, and
   *  applied when this is a Claude chat. It never changes which maker new chats start on. */
  const pickModel = (v: string, from?: string[]) => {
    choices.model = v || undefined;
    if (listed || (from && !from.includes(meta.pick ?? ''))) return; // upkeep's move reaches only a chat on the old row
    store.setMeta({ pick: v || null }); store.set('model', v);
  };
  /** You picked a model row. The same maker's switches this chat, live. The other maker's is saved as where new chats
   *  start, and the window is asked for a chat of that maker here: one that has not started changes in place, and a
   *  started one is moved there, carrying what it was about (not while it is working: then nothing is changed).
   *  `stay` (Settings): only the default changes, no chat is opened. `label`: the row's name, when the caller has it. */
  const pick = (engine: Engine, v: string, stay = false, label?: string) => {
    const leaving = engine !== meta.engine && !(stay && store.started);
    const move = leaving ? canMove(store, engine) : 'no';
    if (move === 'busy') { toast(MOVE_BUSY, { id: 'move-busy' }); return; }
    const from = chatRuns(meta).model; // this chat's model, before the pick is saved
    startOn(engine);
    if (ENGINES[engine].picks) saveOwn(engine, { model: v || undefined });
    else choices.model = v || undefined;
    if (engine === meta.engine) { store.setMeta({ pick: v || null }); store.set('model', v); }
    else if (move === 'ok') void moveChat(store, engine, label ?? rowLabel(all, engine, v), from);
    else if (leaving) window.dispatchEvent(new Event('canopy:other-maker'));
  };
  const setUltracode = (on: boolean, live = !listed) => {
    choices.ultracode = on; if (live) { store.setMeta({ ultracode: on }); store.set('ultracode', on); }
    if (on) setClaudeEffort('max', live);
  };
  /** A stop of the scale for this chat (`null`: none, the model's own default). Ultra is the one stop the makers
   *  switch on differently: Claude Code's is standing orchestration at max effort, Codex's its own level. */
  const setLevel = (level: Effort | null) => {
    const s = effortSettings({ maker: engineMaker(meta.engine) }, level);
    if (s.ultracode) { setUltracode(true); return; }
    if (!listed && ultra) setUltracode(false);
    pickEffort(s.effort);
  };
  /** A stop was chosen on the slider. The stop with the ring is the model's own default: choosing it means "follow
   *  the model", which saves nothing (`chosenLevel`). With nothing chosen already, that is nothing to do. */
  const chooseLevel = (level: Effort) => {
    if (!slider) return;
    const next = chosenLevel(tuned, level, slider.isDefault ? slider.stops[slider.index] : null);
    if (next || !slider.isDefault) { feature('effort_changed'); setLevel(next); }
  };

  // Slash commands (/model, /effort, /fast, /permissions…) drive these controls through window events,
  // so the chips always reflect what was set.
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onOpen = (e: Event) => { if (focused && (e as CustomEvent<string>).detail === part) setOpen(true); };
    const onControl = (e: Event) => {
      if (part !== 'model' || !focused) return;
      // `engine`: whose setting this is (Settings and /model say; nothing said means this chat's maker).
      const detail = (e as CustomEvent<{ key: string; value: unknown; engine?: Engine; stay?: boolean; handled?: boolean; from?: string[] }>).detail;
      const { key, value, engine, stay, from } = detail;
      // Tell the sender a composer took it. With none on screen (Home), Settings saves the choice itself (lib/models.ts).
      detail.handled = true;
      if (key === 'effort' || key === 'ultracode') feature('effort_changed'); else if (key === 'fast') feature('speed_changed');
      const whose = engine ?? meta.engine;
      if (key === 'model') { if (engine) pick(engine, String(value ?? ''), !!stay); else pickModel(String(value ?? ''), from); }
      else if (key === 'effort') {
        if (whose === meta.engine && listed) setOwnEffort(String(value ?? ''));
        else if (ENGINES[whose].picks) saveOwn(whose, { effort: String(value ?? '') || undefined });
        else { if (ultra) setUltracode(false); setClaudeEffort(String(value ?? '')); }
      }
      else if (key === 'fast') {
        if (whose === meta.engine) setFast(value == null ? (listed ? !fastOn : !(meta.fastState === 'on' || meta.fastState === 'cooldown')) : !!value);
        else if (ENGINES[whose].picks) saveOwn(whose, { fast: !!value });
        else choices.fast = !!value;
      }
      else if (key === 'ultracode') setUltracode(value == null ? !ultra : !!value);
      else if (key === 'codeMode') { if (!codeBlocked) setCode(value == null ? !codeOn : !!value); }
    };
    window.addEventListener('canopy:open-menu', onOpen);
    window.addEventListener('canopy:control', onControl);
    return () => { window.removeEventListener('canopy:open-menu', onOpen); window.removeEventListener('canopy:control', onControl); };
  });

  // The lists are main's, and cheap to ask for: look again each time the menu opens.
  useEffect(() => { if (open && part === 'model') { loadModels(); feature('model_menu_opened'); } }, [open, part]);

  const runs = chatRuns(meta);
  const modelChip = (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger data-tour="model" aria-label={`Choose model, ${runs.model}`} className={cn(chip, 'min-w-0 pr-2 pl-2.5 @max-[260px]/toolbar:px-1')}>
        <span className="min-w-0 truncate text-foreground">{runs.model}</span>
        {runs.effort && <span key={runs.effort} className={cn('roll-in shrink-0 @max-[640px]/box:hidden @max-[460px]/toolbar:hidden', runs.accent ? 'ultra-text font-medium' : 'text-muted-foreground')}>{runs.effort}</span>}
        {fastShown && (
          <span className="shrink-0" title={fastPaused ? (meta.fastState === 'cooldown' ? 'Fast is paused after a rate limit and resumes on its own' : `Fast isn't serving: ${fastBlocked ?? 'unavailable'}`) : 'Fast is on'}>
            <Bolt className={cn('h-3.5 w-auto text-foreground transition-opacity', fastPaused && 'opacity-35')} />
          </span>
        )}
        <ChevronDownIcon className="size-3 shrink-0 text-faint" />
      </Popover.Trigger>
      {/* The other maker's rows say what picking them does, once there is a conversation to carry: the chat moves
          there, or cannot until its turn is over (`move`). The tick is on the model the chat runs (`active`), and
          picking your default in a chat that runs another model switches to it (`pickValue`). */}
      <ModelMenu all={all} active={active} engine={meta.engine} started={open && (store.started || canMove(store) !== 'no')} move={open ? canMove(store) : undefined}
        onPick={(m: Model) => {
          // Counted when the pick does something: a chat that is working can't move to the other maker (`pick` says so).
          const other = m.engine !== meta.engine;
          if (!other || canMove(store) !== 'busy') feature(other ? 'engine_changed' : 'model_changed');
          pick(m.engine, pickValue(m, picks, active), false, m.label);
        }} onClose={() => setOpen(false)}>
        <EffortFast slider={slider} onLevel={chooseLevel}
          fast={{ available: !noFast, on: fastShown, disabled: fastPending || (!!fastBlocked && !fastOn), pending: fastPending, title: fastTitle, onChange: () => { feature('speed_changed'); setFast(!fastOn); } }} />
      </ModelMenu>
    </Popover.Root>
  );

  // No tooltip on the mode chip (user preference): the menu itself explains each mode.
  const modeChip = (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger aria-label={mode.label} title={mode.label} className={cn(chip, 'shrink-0 px-2 @max-[260px]/toolbar:px-1')}>
        {/* A mode that edits without asking is marked on its icon alone; the name stays as quiet as its neighbours. */}
        <mode.icon className={cn('size-3.5', risky && 'text-warn')} />
        <span key={mode.value} className="roll-in @max-[640px]/box:hidden @max-[460px]/toolbar:hidden">{shortMode[mode.value]}</span>
        <ChevronDownIcon className="size-3 text-faint @max-[260px]/toolbar:hidden" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={8} className="w-64" onCloseAutoFocus={(e) => e.preventDefault()}>
        <DropdownMenuLabel className="flex items-center">
          Permissions<Kbd className="ml-auto normal-case tracking-normal">⇧⇥</Kbd>
        </DropdownMenuLabel>
        {MODES.map((m, i) => {
          const active = mode.value === m.value;
          const warn = m.value === 'auto' || m.value === 'bypassPermissions';
          return (
            <Fragment key={m.value}>
              {i === 3 && <DropdownMenuSeparator />}
              <DropdownMenuItem onSelect={() => setMode(m.value, store)} className={cn('items-start gap-2.5 py-1.5', active && 'bg-accent/60')}>
                <m.icon className={cn('mt-px size-4', warn ? 'text-warn' : active ? 'text-foreground' : 'text-muted-foreground')} />
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="flex items-center justify-between gap-2">
                    <span className={cn('truncate', active && 'font-medium')}>{m.label}</span>
                    {active && <CheckIcon className="size-3.5 shrink-0 text-foreground" />}
                  </span>
                  <span className="block text-micro text-muted-foreground">{m.hint}</span>
                </span>
              </DropdownMenuItem>
            </Fragment>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return part === 'model' ? modelChip : modeChip;
}

export const fmtTok = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toFixed(n % 1e6 ? 1 : 0)}M` : n >= 1000 ? `${(n / 1000).toFixed(n >= 1e5 ? 0 : 1)}k` : `${n}`);

/** A small ring and a percentage: how full the context window is. Exact numbers on hover; click opens Stats (same as /context). */
export function ContextRing({ pct, used, max }: { pct: number | null; used?: number | null; max?: number | null }) {
  // The plan's usage limits, one line each under the context reading. The ring's colour stays about context only.
  const limits = planLimitLines(useStore().meta, useAccounts());
  if (pct == null) return null;
  const r = 6.5, c = 2 * Math.PI * r, v = Math.min(100, Math.max(0, pct));
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" aria-label={`Context: ${Math.round(v)}% used`} onClick={() => ui.openTab('stats')}
          className="chip flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2 text-ui text-muted-foreground tabular-nums hover:bg-accent hover:text-foreground @max-[260px]/toolbar:px-1">
          <svg viewBox="0 0 16 16" aria-hidden className="size-3.5 shrink-0 -rotate-90">
            <circle cx="8" cy="8" r={r} className="fill-none stroke-foreground/15 stroke-2" />
            {v > 0 && <circle cx="8" cy="8" r={r} className={cn('fill-none stroke-2', v > 80 ? 'stroke-warn' : 'stroke-muted-foreground')} strokeLinecap="round" strokeDasharray={`${(v / 100) * c} ${c}`} />}
          </svg>
          {/* In a narrow pane only the ring shows, like the chips beside it. */}
          <span className="@max-[640px]/box:hidden @max-[360px]/toolbar:hidden">{Math.round(v)}%</span>
        </button>
      </TooltipTrigger>
      <TooltipContent className="flex-col items-center gap-0 text-center">
        <div className="font-medium tabular-nums">{used != null && max ? `${fmtTok(used)} of ${fmtTok(max)} tokens` : 'Context window'}</div>
        <div className="text-muted-foreground tabular-nums">{Math.round(v)}% used{max && used != null ? ` · ${fmtTok(Math.max(0, max - used))} left` : ''}</div>
        {limits.length > 0 && <div className="mt-1">Account usage</div>}
        {limits.map((l) => <div key={l.id} className="text-muted-foreground tabular-nums">{l.text}</div>)}
      </TooltipContent>
    </Tooltip>
  );
}
