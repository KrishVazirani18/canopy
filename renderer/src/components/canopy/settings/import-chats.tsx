import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { api, type Engine } from '@/lib/api';
import { useArchived } from '@/lib/archive';
import { Logo } from '../logo';
import { MakerLogo } from '../maker-logo';
import { Button, control, Page, plural, Row, Section } from './kit';

type Preview = Awaited<ReturnType<typeof api.previewChatImport>>;
const makers = [['claude', 'Claude Code'], ['codex', 'Codex']] as const;

function localDay(daysAgo = 0) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}

export function ImportChats({ back, close }: { back: () => void; close: () => void }) {
  const [day, setDay] = useState(() => localDay(6));
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ day: string; attempt: number; preview: Preview }>();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const archived = useArchived();
  const today = localDay();
  const valid = !!day && day <= today;
  useEffect(() => {
    if (!valid) return;
    let live = true;
    const timer = setTimeout(async () => {
      let preview: Preview;
      try {
        preview = api.previewChatImport ? await api.previewChatImport(day, [...archived]) : { error: 'Restart Canopy to load chat import.' };
      } catch { preview = { error: 'Canopy couldn’t check your chat history.' }; }
      if (live) setResult({ day, attempt, preview });
    }, 180);
    return () => { live = false; clearTimeout(timer); };
  }, [day, valid, archived, attempt]);

  const resultNow = valid && result?.day === day && result.attempt === attempt ? result.preview : null;
  const preview = resultNow && 'counts' in resultNow ? resultNow : null;
  const error = saveError || (resultNow && 'error' in resultNow ? resultNow.error : '');
  const count = preview ? preview.counts.claude + preview.counts.codex : 0;
  async function submit() {
    if (!preview || !count || saving) return;
    setSaving(true);
    setSaveError('');
    try {
      const done = await api.importChats(preview.token);
      if ('error' in done) { setSaveError(done.error); return; }
      window.dispatchEvent(new Event('canopy:sessions-changed'));
      toast(done.added ? `Added ${plural(done.added, 'chat')} to Recents` : 'Your chats are already in Canopy', { icon: <Logo className="size-4 text-brand" /> });
      close();
    } catch { setSaveError('Canopy couldn’t save the import. Try again.'); }
    finally { setSaving(false); }
  }

  const issues: Engine[] = preview?.issues ?? [];
  const retry = () => { setSaveError(''); setAttempt(n => n + 1); };
  return (
    <Page title="Import past chats" back={{ label: 'Chats', onClick: back }}>
      <p className="text-ui text-muted-foreground">Add conversations from this Mac to Recents.</p>
      <Section>
        <Row label={<label htmlFor="chat-import-date">Active since</label>}>
          <input id="chat-import-date" type="date" value={day} max={today} disabled={saving} className={control}
            onChange={e => { setSaveError(''); setDay(e.target.value); }} />
        </Row>
      </Section>
      <Section title="Available to import">
        {makers.map(([engine, name]) => (
          <Row key={engine} label={name} lead={<MakerLogo maker={engine === 'codex' ? 'openai' : 'claude'} className="size-4" />}>
            <span className="text-small tabular-nums text-muted-foreground">{issues.includes(engine) ? 'Unavailable' : preview ? plural(preview.counts[engine], 'chat') : '—'}</span>
          </Row>
        ))}
      </Section>
      <div className="space-y-3">
        <p role="status" className="min-h-5 text-small text-muted-foreground">{error || (!valid ? 'Choose today or an earlier date.' : !preview ? 'Checking chat history…'
          : issues.length ? `Couldn’t read ${issues.map(engine => engine === 'codex' ? 'Codex' : 'Claude Code').join(' or ')} history.`
          : !count ? 'No new chats in this date range.' : preview.counts.existing ? `${plural(preview.counts.existing, 'chat')} already in Canopy.` : '')}</p>
        <div className="flex justify-end gap-2">
          {(!!error || issues.length > 0) && <Button onClick={retry} disabled={saving}>Try Again</Button>}
          <Button onClick={back} disabled={saving}>Cancel</Button>
          <Button primary disabled={!count || !!saveError} busy={saving} onClick={submit}>{count ? `Import ${plural(count, 'chat')}` : 'Import chats'}</Button>
        </div>
      </div>
    </Page>
  );
}
