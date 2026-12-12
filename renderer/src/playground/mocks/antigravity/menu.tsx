// The model menu (model-menu.tsx), with Antigravity's models beside Claude's and OpenAI's. Its parts as they are:
// the search, the four rows, More models grouped by maker, Edit models…, and effort and Fast at the foot. What is
// new is one more group under More models, its rows with Antigravity's mark (in ink, as every mark in this menu is),
// and, when the Google plan offers them, Claude's models run through Antigravity in that same group.
//
// The group's name is the open question: Antigravity, Gemini or Google (the toolbar switches it). The plan variant
// shows why it matters: "Claude Opus 5.5" under "Gemini" reads wrong.
import { Fragment, useEffect, useRef, useState } from 'react';
import { ArrowUpRightIcon, CheckIcon, ChevronDownIcon, GripVerticalIcon, SearchIcon } from 'lucide-react';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuPortal, DropdownMenuSeparator,
  DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { EffortFast } from '@/components/canopy/model-menu';
import { allModels, effortSlider } from '@/lib/models';
import { rowWords } from '@/lib/move-rules';
import { cn } from '@/lib/utils';
import { ChatWindow, FirstTurn, InkMark, Reply, Switched, You, chip, type Maker } from './chat';
import { MAKER_LABEL, useMock } from './state';

type M = { key: string; label: string; maker: Maker };
const m = (maker: Maker, id: string, label: string): M => ({ key: `${maker}:${id}`, label, maker });

const OPUS = m('claude', 'opus', 'Opus 5.5');
const NEON = m('google', 'gemini-4-neon', 'Gemini 4 Neon');
const FOUR: M[] = [OPUS, m('openai', 'gpt-6.1-sol', 'GPT-6.1-Sol'), NEON, m('claude', 'fable', 'Fable 5.2')];
const MORE: M[] = [
  m('claude', 'sonnet', 'Sonnet 5.5'), m('claude', 'haiku', 'Haiku 5.5'),
  m('openai', 'gpt-6.1-astra', 'GPT-6.1-Astra'), m('openai', 'gpt-6.1-mini', 'GPT-6.1-Mini'),
  m('google', 'gemini-4-carbon', 'Gemini 4 Carbon'), m('google', 'gemini-3.8-flash', 'Gemini 3.8 Flash'),
];
// What a Google plan can add: Anthropic's models, run by Antigravity on that plan (agy's "Claude and GPT models").
const VIA: M[] = [m('google', 'claude-opus-5-5', 'Claude Opus 5.5'), m('google', 'claude-sonnet-5-5', 'Claude Sonnet 5.5')];
const ORDER: Maker[] = ['claude', 'openai', 'google'];

// Room for More models on the right, as the real menu keeps it (model-menu.tsx MENU_PADDING).
const MENU_PADDING = { top: 8, bottom: 8, left: 8, right: 8 + 240 + 9 };

// Effort: Claude's six stops, worked out as the real menu does; a Gemini model's two (agy's thought level).
const CLAUDE_SLIDER = effortSlider(allModels([], [])[0], {}, null);
const GEMINI_SLIDER = { stops: ['low', 'high'] as ('low' | 'high')[], labels: ['Low', 'High'], index: 1, isDefault: true, ultraAt: -1, defaultAt: 1 };

export function MenuView() {
  const { frame, naming } = useMock();
  const onAgy = frame === 'on-agy';
  const engine: Maker = onAgy ? 'google' : 'claude';
  const active = onAgy ? NEON : OPUS;
  const [open, setOpen] = useState(true);
  // More models opens with the frame that is about it. Radix closes a submenu while its menu is still settling
  // (the focus moving in), so the frame opens it a moment later and keeps it open through that.
  const showMore = frame === 'more' || frame === 'plan';
  const [moreOpen, setMoreOpen] = useState(false);
  const since = useRef(performance.now());
  useEffect(() => { if (!showMore) return; const t = setTimeout(() => setMoreOpen(true), 120); return () => clearTimeout(t); }, [showMore]);
  const onMore = (next: boolean) => { if (next || !showMore || performance.now() - since.current > 800) setMoreOpen(next); };
  // The row the pointer is on in a still frame: the other maker's row, to show what picking it does.
  const hot = frame === 'four' ? NEON.key : frame === 'on-agy' ? OPUS.key : null;
  const more = frame === 'plan' ? [...MORE, ...VIA] : MORE;
  const name = (maker: Maker) => (maker === 'google' ? MAKER_LABEL[naming] : maker === 'openai' ? 'OpenAI' : 'Claude');

  const row = (r: M, at: 'four' | 'more') => {
    const on = r.key === active.key;
    const opens = r.maker !== engine; // the chat has started: another maker's row moves it there
    const lit = r.key === hot;
    return (
      <DropdownMenuItem key={r.key} onSelect={(e) => e.preventDefault()} data-model-key={r.key}
        className={cn('group', lit && 'bg-accent text-accent-foreground')}>
        {at === 'four' && (
          <span className={cn('flex size-3.5 shrink-0 cursor-grab items-center justify-center text-faint opacity-50 group-data-[highlighted]:opacity-100', lit && 'opacity-100')}>
            <GripVerticalIcon aria-hidden className="size-3.5" />
          </span>
        )}
        <InkMark maker={r.maker} className={cn(on && 'text-foreground')} />
        <span className={cn('min-w-0 flex-1 truncate', on && 'font-medium')}>{r.label}</span>
        {opens && <span className={cn('shrink-0 text-micro text-muted-foreground', lit ? 'block' : 'hidden group-data-[highlighted]:block')}>{rowWords('ok')}</span>}
        {on ? <CheckIcon className="size-3.5 text-foreground" /> : opens && <ArrowUpRightIcon className="size-3.5 text-faint" />}
      </DropdownMenuItem>
    );
  };

  const slider = onAgy ? GEMINI_SLIDER : CLAUDE_SLIDER;
  const model = (
    <DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
      <DropdownMenuTrigger className={cn(chip, 'pr-2 pl-2.5')}>
        <span className="text-foreground">{active.label}</span><span className="text-muted-foreground">High</span><ChevronDownIcon className="size-3 text-faint" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" sideOffset={8} sticky="always" collisionPadding={MENU_PADDING} className="w-64" onCloseAutoFocus={(e) => e.preventDefault()}>
        <label className="flex h-8 items-center gap-2 px-2">
          <SearchIcon className="size-3.5 shrink-0 text-faint" />
          <input placeholder="Search models" aria-label="Search models" autoComplete="off" spellCheck={false}
            className="h-full min-w-0 flex-1 bg-transparent text-ui outline-hidden placeholder:text-faint" />
        </label>
        <DropdownMenuSeparator />
        {FOUR.map((r) => row(r, 'four'))}
        <DropdownMenuSub open={moreOpen} onOpenChange={onMore}>
          <DropdownMenuSubTrigger className="text-muted-foreground"><span className="flex-1">More models</span></DropdownMenuSubTrigger>
          <DropdownMenuPortal>
            <DropdownMenuSubContent sideOffset={9} alignOffset={-5} collisionPadding={8} className="w-60">
              {ORDER.map((maker) => {
                const own = more.filter((r) => r.maker === maker);
                return own.length > 0 && <Fragment key={maker}><DropdownMenuLabel>{name(maker)}</DropdownMenuLabel>{own.map((r) => row(r, 'more'))}</Fragment>;
              })}
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-small text-muted-foreground">Edit models…</DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuPortal>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <EffortFast slider={slider} onLevel={() => {}}
          fast={{ on: false, disabled: onAgy, title: onAgy ? `Fast isn't available for ${active.label}` : 'Faster replies, same model', onChange: () => {} }} />
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <ChatWindow model={model}>
      <FirstTurn />
      {onAgy && <>
        <Switched from={{ maker: 'claude', model: 'Opus 5.5' }} to={{ maker: 'google', model: 'Gemini 4 Neon' }} />
        <You text="Write the fixture in UTC, and run the test in two time zones." />
        <Reply>Done. The fixture builds its expiry with <code className="rounded bg-foreground/[0.06] px-1 font-mono text-[0.9em]">Date.UTC</code>, and the login test now runs once in UTC and once in Los Angeles time. Both pass.</Reply>
      </>}
    </ChatWindow>
  );
}
