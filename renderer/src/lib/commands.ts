// Slash commands that Claude Code shows as interactive terminal UI don't work headlessly.
// Canopy intercepts them here and does the native equivalent. Everything else (prompt-style
// commands like /compact, /init, /review, skills, custom commands) passes through to Claude Code.
//
// In an OpenAI chat the same commands drive the same controls: /model finds a name among that maker's models first,
// /effort takes the model's own levels, and the ones that only exist as Claude Code screens say so instead of opening.
// Its /compact, /review and /goal pass through like any message, as in a Claude chat: there the chat's own session
// reads them and makes Codex's call instead of starting a turn (src/core/codex-commands.mjs). Nothing here knows
// which of the two will read a command.
import { toast } from 'sonner';
import { api, type Engine } from './api';
import { choices } from './choices';
import { otherEngines } from './engine-registry';
import { effortStops, findModel } from './engine-rules';
import { chatRow, claudeChatsOnly, claudeRows, engineRows } from './engines';
import { store as mainStore, type Store } from './store';
import { feature, setting } from './telemetry';
import { ui } from './ui';
import { modelLabel, setMode } from '@/components/canopy/controls';

const emit = (name: string, detail?: unknown) => window.dispatchEvent(new CustomEvent(name, { detail }));
const control = (key: string, value?: unknown, engine?: Engine) => emit('canopy:control', { key, value, engine });

// Commands that only exist as terminal screens: open the real Claude Code in the Terminal tab and type them there.
const TERMINAL = new Set([
  'config', 'settings', 'login', 'logout', 'doctor', 'checkup', 'agents', 'hooks', 'memory', 'plugin', 'plugins', 'skills',
  'output-style', 'keybindings', 'terminal-setup', 'ide', 'install-github-app', 'install-slack-app', 'privacy-settings',
  'sandbox', 'add-dir', 'rewind', 'checkpoint', 'undo', 'export', 'tasks', 'bashes', 'todos', 'release-notes', 'upgrade',
  'feedback', 'bug', 'copy', 'statusline', 'teleport', 'tp', 'workflows',
]);
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const MODE_ALIASES: Record<string, string> = {
  ask: 'default', default: 'default', manual: 'default', acceptedits: 'acceptEdits', 'auto-edit': 'acceptEdits', autoedit: 'acceptEdits',
  plan: 'plan', auto: 'auto', bypass: 'bypassPermissions', bypasspermissions: 'bypassPermissions',
};

/** The model a typed name means, whose it is, and what to call it. The chat's own maker is looked in first, then the
 *  others, so a name two makers have means the one you are on. No match: the name as typed, for this chat's maker. */
function resolveModel(arg: string, store: Store): { value: string; engine: Engine; label: string } {
  const mine = store.meta.engine;
  if (arg.trim().toLowerCase() === 'default') return { value: '', engine: mine, label: 'the default model' };
  // Claude's rows are the chat's own, and named the way its chip names them; every other maker's are main's, by their own names.
  const rowsOf = (e: Engine): { value: string; displayName?: string; description?: string }[] => (e === 'claude' ? claudeRows(store.meta) : engineRows(e));
  const label = (e: Engine, value: string, shown?: string) => (e === 'claude' ? modelLabel(store.meta, value) : shown || value);
  for (const engine of [mine, ...otherEngines(mine)]) {
    const hit = findModel(arg, rowsOf(engine), []);
    if (hit) return { value: hit.row.value, engine, label: label(engine, hit.row.value, hit.row.displayName) };
  }
  return { value: arg.trim(), engine: mine, label: label(mine, arg.trim()) };
}

/** Returns true if the command was handled natively (don't send it to Claude Code). */
export function runCommand(text: string, ctx: { cwd: string | null; store?: Store }): boolean {
  const store = ctx.store ?? mainStore; // a Multi mode pane passes its own chat's store
  const m = text.trim().match(/^\/([\w:-]+)(?:\s+([\s\S]*))?$/);
  if (!m) return false;
  const name = m[1].toLowerCase();
  const arg = (m[2] ?? '').trim();

  switch (name) {
    case 'model':
      if (!arg) emit('canopy:open-menu', 'model');
      // The other maker's model follows the picker's rule: a started chat stays as it is and a new one opens.
      else { const v = resolveModel(arg, store); feature(v.engine === store.meta.engine ? 'model_changed' : 'engine_changed'); control('model', v.value, v.engine); toast(`Switched to ${v.label}`); }
      return true;
    case 'effort': {
      const a = arg.toLowerCase();
      if (!a || a === 'status') emit('canopy:open-menu', 'model');
      else if (store.meta.engine !== 'claude' && !['auto', 'default', 'reset'].includes(a)) {
        // A chat on another engine (OpenAI's): the levels are the model's own. Its "ultra" is one of them; ultracode is Claude Code's.
        const stops = effortStops(chatRow(store.meta.engine, store.meta));
        if (a.startsWith('ultracode')) claudeChatsOnly(store.meta);
        else if (stops.includes(a)) control('effort', a);
        else toast.error(stops.length ? `“${arg}” isn’t an effort level on this model. Try ${stops.join(', ')}.` : 'This model has no effort levels.');
      }
      else if (a.startsWith('ultracode') || a === 'ultra') control('ultracode', !a.endsWith('off'));
      else if (['auto', 'default', 'reset'].includes(a)) control('effort', '');
      else if (EFFORTS.includes(a)) control('effort', a);
      else { toast.error(`“${arg}” isn’t an effort level. Try low, medium, high, xhigh, max, or ultracode.`); }
      return true;
    }
    case 'ultracode': if (!claudeChatsOnly(store.meta)) control('ultracode', arg ? !/^off$/i.test(arg) : undefined); return true;
    case 'fast': control('fast', arg ? /^on$/i.test(arg) : undefined); return true;
    case 'codemode': case 'code-mode': {
      if (claudeChatsOnly(store.meta)) return true;
      // The choice is for new chats: a chat that has started keeps the tools it started with.
      const on = arg ? /^on$/i.test(arg) : !choices.codeMode;
      if (on && store.meta.codeBlocked) { toast.error(store.meta.codeBlocked); return true; }
      control('codeMode', on);
      setting('code_mode', on);
      toast(on ? 'Code Mode is on for new chats' : 'Code Mode is off for new chats');
      return true;
    }
    case 'clear': case 'reset': case 'new': emit('canopy:new-session'); return true;
    case 'resume': case 'continue': ui.set({ palette: true }); return true;
    case 'permissions': case 'allowed-tools':
      if (arg && MODE_ALIASES[arg.toLowerCase()]) setMode(MODE_ALIASES[arg.toLowerCase()], store);
      else emit('canopy:open-menu', 'mode');
      return true;
    case 'plan':
      setMode('plan', store);
      if (arg) return false; // "/plan <task>": switch to plan mode, then send the task as a normal message
      return true;
    case 'context': case 'cost': case 'stats': case 'status':
      ui.openTab('stats'); return true;
    case 'usage': emit('canopy:usage'); return true;
    case 'mcp': if (!arg) { ui.openSettings('connectors'); return true; } break;
    case 'diff': ui.openTab('changes'); return true;
    case 'rename':
      if (arg && store.meta.sessionId) {
        api.rename(store.meta.sessionId, arg, ctx.cwd ?? undefined).then(() => emit('canopy:sessions-changed'));
        feature('chat_renamed');
        toast(`Renamed to “${arg}”`);
      } else toast('Send a message first, then use /rename <title>.');
      return true;
    case 'remote-control': case 'rc': {
      // This same chat on claude.ai/code and in the Claude app. Claude Code keeps the link while the chat is open.
      if (claudeChatsOnly(store.meta)) return true;
      const off = /^(off|stop|disable)$/i.test(arg);
      if (!store.meta.sessionId) { toast('Send a message first, then use /rc.'); return true; }
      feature(off ? 'remote_control_off' : 'remote_control_on');
      store.remoteControl(!off, arg && !off ? arg : undefined).then((r) => {
        if (!r.ok) {
          // Claude Code's own wording points at `claude auth login`; in Canopy the sign-in lives in Settings.
          const why = r.code === 'no-session' ? 'Send a message first, then use /rc.'
            : /subscription|claude\.ai account|not signed in/i.test(r.message ?? '') ? 'Remote Control needs a Claude subscription sign-in. Add one in Settings → Accounts.'
            : r.message || 'Couldn’t turn on Remote Control.';
          toast.error(why, { id: 'remote-control' });
          return;
        }
        if (off) { toast('Remote Control is off for this chat.', { id: 'remote-control' }); return; }
        const url = r.url;
        toast('Remote Control is on', {
          id: 'remote-control', duration: 10000,
          description: 'Open this chat in the Claude app or at claude.ai/code. Type /rc off to stop.',
          ...(url && { action: { label: 'Open', onClick: () => window.open(url, '_blank') } }),
        });
      });
      return true;
    }
    case 'theme': emit('canopy:open-settings'); return true;
    case 'help': setTimeout(() => emit('canopy:prefill', '/')); return true; // after send() clears the box
    case 'exit': case 'quit': toast('Close the window to quit Canopy.'); return true;
  }

  // A custom command or skill with the same name wins (interactive built-ins never appear in meta.commands).
  if (TERMINAL.has(name) && !store.meta.commands.some((c) => c.name.toLowerCase() === name)) {
    if (claudeChatsOnly(store.meta)) return true; // these are Claude Code's own screens
    if (store.meta.busy && !confirm('Canopy is still working. Opening the terminal stops it. Open anyway?')) return true;
    ui.openTab('terminal', { terminalLive: true, terminalCommand: text.trim() });
    return true;
  }
  return false; // passthrough
}
