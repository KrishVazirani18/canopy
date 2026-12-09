import { toast } from 'sonner';
import { saveForkDraft } from './composer-drafts';
import { api } from './api';
import { ui } from './ui';

const pending = new Set<string>();
export function openForkChat(cwd: string, id: string, paneKey?: string) {
  if (ui.get().multi) {
    ui.set({ view: 'chat' });
    window.dispatchEvent(new CustomEvent('canopy:pane-open', { detail: { dir: cwd, id, paneKey, inPlace: true } }));
  } else window.dispatchEvent(new CustomEvent('canopy:open-chat', { detail: { cwd, sessionId: id } }));
}

export async function forkChat(id: string, cwd: string | null, before?: string, paneKey?: string, segment?: string) {
  const key = JSON.stringify([id, before, segment]);
  if (pending.has(key)) return;
  pending.add(key);
  try {
    if (!api.forkChat) throw new Error('Restart Canopy to use Fork.');
    const result = await api.forkChat({ id, cwd, before, segment });
    if ('error' in result) throw new Error(result.error);
    if (result.draft) {
      await saveForkDraft(result.id, result.cwd, result.draft);
    }
    window.dispatchEvent(new Event('canopy:sessions-changed'));
    openForkChat(result.cwd, result.id, paneKey);
  } catch (e) {
    toast.error('Couldn’t fork chat', { description: e instanceof Error ? e.message : String(e) });
  } finally { pending.delete(key); }
}
