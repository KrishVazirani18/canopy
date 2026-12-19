import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { isMac } from '@/lib/platform';
import { Button, Row, Section, Select, control, input } from './kit';

// What the system is called where its own default apps are meant.
const systemName = () => (isMac() ? 'macOS' : 'Windows');

export function FileApps() {
  const service = api?.fileApps;
  const [apps, setApps] = useState<Record<string, string> | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (typeof service?.list !== 'function') return;
    let current = true;
    service.list().then((result) => {
      if (!current) return;
      if ('error' in result) setError(result.error);
      else setApps(result.apps);
    }).catch(() => { if (current) setError('Couldn’t load file preferences.'); });
    return () => { current = false; };
  }, [service, retry]);

  if (typeof service?.list !== 'function') return null;
  const change = async (extension: string, action: 'choose' | 'reset', adding = false) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await service.set(extension, action);
      if ('error' in result) { toast.error(result.error); return; }
      setApps(result.apps);
      if (adding && !result.canceled) setDraft(null);
    } catch { toast.error('Couldn’t save the application choice.'); }
    finally { setBusy(false); }
  };

  return (
    <Section title="Open files with" footer={`Applies to files opened from Canopy. Other file types use your ${systemName()} default.`}>
      {apps === null ? (
        <Row label={error || 'Loading file preferences…'}>
          {error && <Button onClick={() => { setError(''); setRetry(n => n + 1); }}>Try Again</Button>}
        </Row>
      ) : <>
        {['.md', ...Object.keys(apps).filter(ext => ext !== '.md').sort()].map(ext => (
          <Row key={ext} label={ext === '.md' ? 'Markdown (.md)' : ext}>
            <Select label={`Application for ${ext} files`} value={apps[ext] ? 'current' : 'default'}
              options={[
                { value: 'default', label: `${systemName()} default` },
                ...(apps[ext] ? [{ value: 'current', label: apps[ext] }] : []),
                { value: 'choose', label: isMac() ? 'Choose Application…' : 'Choose an App…', separatorBefore: true },
              ]}
              onChange={value => {
                if (value === 'choose') void change(ext, 'choose');
                if (value === 'default' && apps[ext]) void change(ext, 'reset');
              }} />
          </Row>
        ))}
        {draft === null ? (
          <div className="px-4 py-2"><Button disabled={busy} onClick={() => setDraft('')}>Add File Type…</Button></div>
        ) : (
          <form className="flex flex-wrap items-center gap-2 px-4 py-2" onSubmit={e => { e.preventDefault(); void change(draft, 'choose', true); }}>
            <input autoFocus aria-label="File extension" placeholder=".pdf" value={draft} maxLength={33} disabled={busy}
              className={`${input} min-w-20 flex-1`} onChange={e => setDraft(e.target.value)}
              onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setDraft(null); } }} />
            <button type="submit" className={control} disabled={!draft.trim() || busy}>{isMac() ? 'Choose Application…' : 'Choose an App…'}</button>
            <button type="button" className={control} disabled={busy} onClick={() => setDraft(null)}>Cancel</button>
          </form>
        )}
      </>}
    </Section>
  );
}
