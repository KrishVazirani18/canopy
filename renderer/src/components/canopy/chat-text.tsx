// Messages between your chats, drawn the way Slack's compact mode draws a channel: one line each, the time, the
// sending chat's mark (Claude, Codex, Antigravity), its name in bold and the words. A chat can message another through
// Claude Code's own SendMessage (Claude to Claude) or Canopy's message_chat (any chat to any other,
// src/core/message-chat.mjs). Both kinds read the same here.
//
// Messages that follow one another are one block (PeerMessages): it shows the latest few and folds the earlier ones
// behind "Show N earlier", and a long message shows two lines with "Show more". So a long back-and-forth between two
// chats takes a few lines of the reply, not the screen. In the chat that sent a message it is "This chat to <name>",
// with "Sending…" or "Not delivered" under it until it has arrived; in the chat that got it, it is that chat's name.
// None of it is a bubble on the right, so a message no one typed never looks like one you did.
import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { StoreContext, type Item, type ToolItem, type UserItem } from '@/lib/store';
import { AntigravityLogo, ClaudeLogo, OpenAILogo } from './maker-logo';

/** Claude Code's tool for messaging another session. */
export const SEND_TOOL = 'SendMessage';
/** Canopy's own (src/core/message-chat.mjs): any chat to any other, Claude, Codex or Antigravity. Its target is `chat`. */
export const MESSAGE_CHAT_TOOL = 'mcp__canopy_chats__message_chat';

/** Who writes as each engine. */
const AGENT: Record<string, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };
export const agentOf = (engine: string | undefined) => AGENT[engine ?? ''] ?? 'Claude';
const LOGO = { claude: ClaudeLogo, codex: OpenAILogo, antigravity: AntigravityLogo } as const;
function EngineMark({ engine, className }: { engine?: string; className?: string }) {
  const L = LOGO[(engine ?? 'claude') as keyof typeof LOGO] ?? ClaudeLogo;
  return <L className={className} />;
}

/** One of Claude's own helpers (an agent it started, addressed by id) is not another chat: that stays an ordinary step. */
const AGENT_ID = /^a[0-9a-f]{6,}$/;

/** A message this chat sent another one (a SendMessage call that carries words; a bare "tell me when it's idle" doesn't). */
export const isSentText = (it: { t: string; name?: string; input?: Record<string, unknown> }): boolean =>
  it.t === 'tool' && typeof it.input?.message === 'string' && !!it.input.message.trim()
  && ((it.name === SEND_TOOL && !AGENT_ID.test(String(it.input.to ?? '').trim()))
    || (it.name === MESSAGE_CHAT_TOOL && typeof it.input.chat === 'string' && !!it.input.chat.trim()));

/** A message another chat sent this one. */
export const isReceivedText = (it: Item): it is UserItem => it.t === 'user' && it.peer != null;

/** The chat's name as people read it: "Docs [a1b2c3]" is Docs, and a raw address is just "another chat". */
export function chatName(to: unknown): string {
  const s = typeof to === 'string' ? to.trim().replace(/\s*\[[^\]]*\]$/, '') : '';
  if (!s || /^(uds|bridge|https?):/.test(s) || s.includes('/')) return 'another chat';
  return s === 'main' ? 'the main chat' : s;
}

/** A short fingerprint of a chat's address, made the same way as the engine's (chatKey in src/core/adapter.mjs). */
const chatKey = (addr: string) => { let h = 0x811c9dc5; for (let i = 0; i < addr.length; i++) h = Math.imul(h ^ addr.charCodeAt(i), 0x01000193); return `c${(h >>> 0).toString(36)}`; };

type Delivery = 'sending' | 'delivered' | 'failed';
function delivery(item: ToolItem): Delivery {
  if (item.status === 'running' || item.status === 'approval') return 'sending';
  if (item.isError || item.status === 'error' || /"success"\s*:\s*false/.test(item.result ?? '') || /^Not delivered/.test(item.result ?? '')) return 'failed';
  return 'delivered';
}
/** Why it did not arrive, as message_chat said it ("Not delivered to "X": it is open in the terminal view."). */
const whyNot = (item: ToolItem) => /^Not delivered to "[^"]*":\s*(.+?)(?:\s+Ask the user to pass it on themselves\.)?$/s.exec(item.result ?? '')?.[1]?.replace(/\.$/, '') ?? null;

const time = (at: number) => (at > 0 ? new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');

/** One message: the time, the sender's mark, who, and the words, two lines at most until "Show more". */
function PeerLine({ at, engine, who, to, text, status, cont, className }: {
  at: number; engine?: string; who: string; to?: string; text: string; status?: { tone: 'sending' | 'failed'; text: string };
  /** It follows a message from the same chat to the same chat: like Slack, only the words (the time on hover). */
  cont?: boolean; className?: string;
}) {
  const body = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  // Measured, not guessed from the length: whether the words run past two lines at this width. Again whenever the
  // width changes (a pane opened, the window resized, or the row was laid out after it was first drawn).
  useLayoutEffect(() => {
    const el = body.current;
    if (!el || open) return;
    const measure = () => setLong(el.scrollHeight > el.clientHeight + 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, open]);
  return (
    <div className={cn('group/pl -mx-2 flex gap-2 rounded-md px-2 py-0.5 text-small leading-5 transition-colors hover:bg-foreground/[0.03]', className)}>
      <span className={cn('w-[60px] shrink-0 whitespace-nowrap text-right text-micro leading-5 text-faint tabular-nums', cont && 'opacity-0 transition-opacity group-hover/pl:opacity-100')}>{time(at)}</span>
      {cont ? <span aria-hidden className="w-3.5 shrink-0" /> : <EngineMark engine={engine} className="mt-[3px] size-3.5 shrink-0 text-foreground/70" />}
      <div className="min-w-0 flex-1">
        <div ref={body} className={cn('whitespace-pre-wrap [overflow-wrap:anywhere]', !open && 'line-clamp-2')}>
          {!cont && <span className="mr-1.5 font-semibold text-foreground">{who}</span>}
          {to && !cont && <span className="mr-1.5 text-faint">to <span className="text-muted-foreground">{to}</span></span>}
          <span className="text-foreground/85">{text.trim()}</span>
        </div>
        {(long || open || status) && (
          <div className="flex items-center gap-3 text-micro">
            {status && <span className={status.tone === 'failed' ? 'text-destructive' : 'shimmer-text text-faint'}>{status.text}</span>}
            {(long || open) && <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="rounded-sm text-muted-foreground hover:text-foreground">{open ? 'Show less' : 'Show more'}</button>}
          </div>
        )}
      </div>
    </div>
  );
}

/** A message another of your chats sent this one. */
export function ReceivedText({ user, cont, className }: { user: UserItem; cont?: boolean; className?: string }) {
  const named = user.peer || 'Another chat';
  const who = user.senderTaskId ? (user.peer ? `${user.peer} (agent)` : 'An agent') : named;
  return <PeerLine className={className} cont={cont} at={user.at} engine={user.peerEngine ?? 'claude'} who={who} text={user.text} />;
}

/** A message this chat sent another one. A reply to a chat that wrote here first is sent to its address (or id), not
 *  its name: the name comes from that chat's message, which carries both. */
export function SentText({ item, cont, className }: { item: ToolItem; cont?: boolean; className?: string }) {
  const store = useContext(StoreContext);
  const d = delivery(item);
  const canopy = item.name === MESSAGE_CHAT_TOOL;
  const to = String((canopy ? item.input.chat : item.input.to) ?? '').trim();
  let name = canopy ? sentName(item, to) : chatName(to);
  if (name === 'another chat' || canopy) {
    for (let i = store.items.length - 1; i >= 0; i--) {
      const it = store.items[i];
      if (it.t === 'user' && it.peer && (canopy ? it.peerChat === to : it.peerAddr === chatKey(to))) { name = it.peer; break; }
    }
  }
  const why = d === 'failed' && canopy ? whyNot(item) : null;
  return (
    <PeerLine className={className} cont={cont} at={item.at} engine={store.meta.engine} who="This chat" to={name} text={String(item.input.message ?? '')}
      status={d === 'sending' ? { tone: 'sending', text: 'Sending…' } : d === 'failed' ? { tone: 'failed', text: why ? `Not delivered · ${why}` : 'Not delivered' } : undefined} />
  );
}

/** Who a message_chat call went to: the name its result gives ("Delivered to "X" [id …]"), else what it was asked
 *  for when that was words from a title, else "another chat" (an id means nothing to a person). */
function sentName(item: ToolItem, to: string): string {
  const said = /(?:Delivered|Not delivered) to "([^"]+)"/.exec(item.result ?? '')?.[1];
  if (said) return said;
  return !to || /^[0-9a-f-]{6,}$/i.test(to) ? 'another chat' : to;
}

/** Who wrote to whom, for telling whether a message follows one from the same chat to the same chat. */
const thread = (it: ToolItem | UserItem) => it.t === 'user'
  ? `from:${it.peerChat ?? it.peerAddr ?? it.peer ?? ''}:${it.senderTaskId ?? ''}`
  : `to:${String((it.name === MESSAGE_CHAT_TOOL ? it.input.chat : it.input.to) ?? '').trim()}`;

/** Messages in a row shown before the earlier ones fold away. */
const FOLD = 4;

/** Messages between chats that follow one another, as one block: the latest few, the earlier ones a click away. */
export function PeerMessages({ items, className }: { items: (ToolItem | UserItem)[]; className?: string }) {
  const [all, setAll] = useState(false);
  const hidden = all ? 0 : Math.max(0, items.length - FOLD);
  const toggle = 'ml-[90px] self-start rounded-sm text-micro text-muted-foreground hover:text-foreground';
  return (
    <div className={cn('flex flex-col', className)}>
      {hidden > 0 && <button type="button" onClick={() => setAll(true)} className={cn(toggle, 'mb-0.5')}>Show {hidden} earlier</button>}
      {items.slice(hidden).map((it, i, shown) => {
        const cont = i > 0 && thread(shown[i - 1]) === thread(it);
        return it.t === 'user' ? <ReceivedText key={it.key} user={it} cont={cont} /> : <SentText key={it.key} item={it} cont={cont} />;
      })}
      {all && items.length > FOLD && <button type="button" onClick={() => setAll(false)} className={cn(toggle, 'mt-0.5')}>Show less</button>}
    </div>
  );
}
