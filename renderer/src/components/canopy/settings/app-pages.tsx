// Settings → General, Appearance and Shortcuts. Models is settings-models.tsx; the tool pages are customize-pages.tsx.
// General writes through the same composer event as the chips under the message box (canopy:control), so the two
// always agree; Appearance is the theme the window applies at launch (index.html's __applyTheme).
import { useEffect, useState } from 'react';
import { PlayIcon } from 'lucide-react';
import { Kbd } from '@/components/ui/kbd';
import { MODES, setMode } from '../controls';
import { choices } from '@/lib/choices';
import { SOUNDS, getSound, setSound, testSound, type SoundId } from '@/lib/sound';
import { api } from '@/lib/api';
import { useStore } from '@/lib/store';
import { setting } from '@/lib/telemetry';
import { cn } from '@/lib/utils';
import { themes, paperPalettes, setTheme, setPaperPalette, useThemePreference, usePaperPalette, type Theme } from '@/themes/theme';
import { IconButton, Page, Row, Section, Select, Status, Switch } from './kit';

// ---------- General ----------
const send = (key: string, value: unknown) => window.dispatchEvent(new CustomEvent('canopy:control', { detail: { key, value, stay: true } }));

/** `part`: 'chats' is permissions and the finish sound; 'advanced' Code Mode and Canopy Kit. */
export function General({ part, defaultMode }: { part?: 'chats' | 'advanced'; defaultMode?: string } = {}) {
  const { meta } = useStore();
  const [, bump] = useState(0);
  const after = () => setTimeout(() => bump((n) => n + 1));
  const [sound, setSoundState] = useState<SoundId>(getSound);
  // Canopy Kit lives in main (src/core/plugin.mjs): read once here, then each flip is saved there for new chats.
  const [kitOn, setKitOn] = useState<boolean | null>(null);
  useEffect(() => { if (typeof api?.kit?.get !== 'function') { setKitOn(true); return; } api.kit.get().then((r) => setKitOn('on' in r ? r.on : true), () => setKitOn(true)); }, []);
  const flipKit = (v: boolean) => { setKitOn(v); api?.kit?.set(v).then((r) => { if ('on' in r) setKitOn(r.on); }); setting('canopy_kit', v); };
  const codeOn = !!choices.codeMode; // your choice for new chats: a chat that has started keeps what it started with
  const mode = MODES.find((m) => m.value === (choices.mode ?? defaultMode ?? 'default')) ?? MODES[0];
  return (
    <Page title="General">
      <Section title={part === 'chats' ? undefined : 'New chats'}>
        {/* The two modes that run things without asking carry the one small amber dot. */}
        {part !== 'advanced' && <Row label="Permissions" detail={mode.value === 'auto' || mode.value === 'bypassPermissions' ? <Status tone="attention">{mode.hint}</Status> : mode.hint}>
          <Select label="Permissions" value={mode.value} width="w-72" onChange={(v) => { choices.mode = v; setMode(v); setting('default_mode', v); after(); }}
            options={MODES.map((m, i) => ({ value: m.value, label: m.label, detail: m.hint, separatorBefore: i === 3 }))} />
        </Row>}
        {part !== 'chats' && <><Row label="Code Mode" detail={!codeOn && meta.codeBlocked ? meta.codeBlocked : 'Runs multi-step tool work as one script and reads only the result'}>
          <Switch label="Code Mode" on={codeOn} onChange={(v) => { send('codeMode', v); setting('code_mode', v); after(); }} />
        </Row>
        <Row label="Canopy Kit" detail="Design guidance for pages, apps and decks, used where you leave things open. Your instructions always come first">
          <Switch label="Canopy Kit" on={kitOn ?? true} onChange={flipKit} />
        </Row></>}
      {part !== 'advanced' && <Row label="Sound when a chat finishes" detail={sound === 'none' ? 'Off' : undefined}>
          <IconButton label="Play" onClick={() => testSound(sound)} disabled={sound === 'none'}><PlayIcon /></IconButton>
          <Select label="Sound" value={sound} width="w-40" options={SOUNDS.map((s) => ({ value: s.id, label: s.label }))}
            onChange={(id) => { setSound(id); setSoundState(id); testSound(id); setting('sound', id); }} />
        </Row>}
      </Section>
    </Page>
  );
}

// ---------- Appearance ----------
// Light and Dark: a sheet of paper on its stock, in each one's colors. System: the two, split.
const PAPER = { stock: '#efeee8', back: '#f9f7f1', sheet: '#fffdf8', ink: '#292923' };
const PAPER_DARK = { stock: 'var(--paper-rail)', back: 'var(--paper-page)', sheet: 'var(--paper-card)', ink: 'var(--paper-ink)' };

function PaperSwatch({ dark }: { dark: boolean }) {
  const c = dark ? PAPER_DARK : PAPER;
  return (
    <svg aria-hidden="true" viewBox="0 0 160 100" className="absolute inset-0 size-full" style={{ background: c.stock, color: c.ink }}>
      <rect x="30" y="19" width="93" height="65" transform="rotate(-7 76 52)" fill={c.back} stroke="currentColor" strokeOpacity=".38" />
      <path d="M38 12h77l13 13v57H38Z" fill={c.sheet} stroke="currentColor" strokeOpacity=".6" />
      <path d="M115 12v13h13" fill={c.back} stroke="currentColor" strokeOpacity=".6" />
      <path d="M50 27h29" fill="none" stroke="currentColor" strokeWidth="3.5" />
      <path d="M50 39.5h60m-60 6h48m-48 6h55" fill="none" stroke="currentColor" strokeOpacity=".6" strokeWidth="1.5" />
      <path d="M50 68.5h54" stroke="currentColor" strokeOpacity=".35" />
      <path d="M109.5 64.5h8v8h-8Z" fill="none" stroke="currentColor" strokeOpacity=".7" />
    </svg>
  );
}

export function Appearance() {
  const theme = useThemePreference();
  const palette = usePaperPalette();
  const pick = (t: Theme, control: HTMLElement) => { setTheme(t, control); setting('theme', t); };
  return (
    <Page title="Appearance">
      <Section title="Theme">
        <div role="radiogroup" aria-label="Theme" className="grid grid-cols-[repeat(auto-fit,minmax(88px,1fr))] gap-3 p-4">
          {themes.map((t) => (
            <button key={t.id} role="radio" aria-checked={theme === t.id} onClick={e => pick(t.id, e.currentTarget)} className="group text-center outline-none">
              <div data-paper-palette={t.id === 'paper-dark' ? palette : undefined} className={cn('relative aspect-[16/10] overflow-hidden rounded-lg border border-hairline ring-2 ring-offset-2 ring-offset-card transition-shadow',
                theme === t.id ? 'ring-foreground' : 'ring-transparent group-hover:ring-foreground/15 group-focus-visible:ring-foreground/30')}>
                <PaperSwatch dark={t.id === 'paper-dark'} />
                {t.id === 'system' && <div data-paper-palette={palette} className="absolute inset-0" style={{ clipPath: 'polygon(55% 0, 100% 0, 100% 100%, 45% 100%)' }}><PaperSwatch dark /></div>}
              </div>
              <div className={cn('mt-2.5 text-small', theme === t.id ? 'text-foreground' : 'text-muted-foreground')}>{t.label}</div>
            </button>
          ))}
        </div>
        <Row label="Dark palette">
          <div className="grid w-28 [&>button]:justify-between">
            <Select label="Dark palette" value={palette} onChange={setPaperPalette} width="w-40"
              options={paperPalettes.map(p => ({ value: p, label: p }))} />
          </div>
        </Row>
      </Section>
    </Page>
  );
}

// ---------- Shortcuts ----------
const SHORTCUTS: { group: string; keys: [string, string][] }[] = [
  { group: 'Canopy', keys: [['New chat', '⌘N'], ['Search chats and actions', '⌘K'], ['Settings', '⌘,'], ['Show or hide the sidebar', '⌘B'], ['Show or hide the panel', '⌘I'], ['Open terminal', '⌘J'], ['Close the panel', 'Esc']] },
  { group: 'Message box', keys: [['Send', '↵'], ['New line', '⇧↵'], ['Commands and skills', '/'], ['Mention a file', '@'], ['Switch permissions', '⇧⇥']] },
  { group: 'While Claude works', keys: [['Stop', 'Esc'], ['Send now, steering the reply', '⌘↵'], ['Steer with what’s typed or queued', 'Esc Esc']] },
];
const keyParts = (k: string) => k.split(' ').flatMap((chord, i) => [...(i ? [' '] : []), ...chord.split(/(?=[⌘⇧⌥⌃])|(?<=[⌘⇧⌥⌃])/).filter(Boolean)]);

export function Shortcuts() {
  return (
    <Page title="Shortcuts">
      {SHORTCUTS.map((g) => (
        <Section key={g.group} title={g.group}>
          {g.keys.map(([label, keys]) => (
            <Row key={label} label={label}>
              <span className="flex items-center gap-1">{keyParts(keys).map((p, i) => p === ' ' ? <span key={i} className="w-1" /> : <Kbd key={i}>{p}</Kbd>)}</span>
            </Row>
          ))}
        </Section>
      ))}
    </Page>
  );
}
