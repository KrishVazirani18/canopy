// Moving a chat between makers, with three of them. The chat's menu in the title bar (title-bar.tsx `ChatMenu`) has
// one "Move to …" for each other maker that has models to offer, each on the last model picked for that maker; the
// item's own mark says which maker it goes to (with two of them, the one arrows icon no longer tells them apart).
// After a move, the transcript says where it changed with the same line it has today (handoff-line.tsx), each
// model with its maker's mark: to Antigravity, and back.
import { useState } from 'react';
import { BarChart3Icon, CopyIcon, PencilIcon, SquareTerminalIcon } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { moveLine } from '@/lib/move-rules';
import { ChatTitle, ChatWindow, Code, FirstTurn, InkMark, ModelChip, Reply, Switched, TITLE, You, type Maker } from './chat';
import { MAKER_LABEL, useMock } from './state';

const LAST: Record<Maker, string> = { claude: 'Opus 5.5', openai: 'GPT-6.1-Sol', google: 'Gemini 4 Neon' };

function ChatMenu({ on }: { on: Maker }) {
  const { naming } = useMock();
  const [open, setOpen] = useState(true);
  const name = (maker: Maker) => (maker === 'google' ? MAKER_LABEL[naming] : maker === 'openai' ? 'OpenAI' : 'Claude');
  const others = (['claude', 'openai', 'google'] as Maker[]).filter((x) => x !== on);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
      <DropdownMenuTrigger aria-label="Chat details"
        className="flex h-7 min-w-0 items-center gap-1 rounded-md outline-none hover:bg-sidebar-hover data-[state=open]:bg-sidebar-hover">
        <ChatTitle title={TITLE} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" sideOffset={6} className="w-[22rem] p-1.5" onCloseAutoFocus={(e) => e.preventDefault()}>
        <div className="px-2 pt-1.5 pb-2">
          <div className="truncate text-ui font-medium">{TITLE}</div>
          <div className="mt-0.5 truncate text-small text-muted-foreground">{LAST[on]} · High · canopy</div>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem><PencilIcon />Rename</DropdownMenuItem>
        <DropdownMenuItem><CopyIcon />Copy Chat ID</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem><BarChart3Icon />Stats</DropdownMenuItem>
        {/* The terminal is Claude Code's own: neither an OpenAI chat nor an Antigravity chat has one to open. */}
        {on === 'claude' && <DropdownMenuItem><SquareTerminalIcon />Open in Terminal<DropdownMenuShortcut>⌘J</DropdownMenuShortcut></DropdownMenuItem>}
        <DropdownMenuSeparator />
        {/* A little wider than today's (w-80): "Continues in Gemini 4 Neon with this chat’s context" has to fit. */}
        {others.map((maker) => (
          <DropdownMenuItem key={maker} className="items-start">
            <InkMark maker={maker} className="mt-0.5 size-4 text-muted-foreground" />
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block">Move to {name(maker)}</span>
              <span className="block truncate text-micro text-muted-foreground">{moveLine(LAST[maker], 'ok')}</span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function MoveView() {
  const { frame } = useMock();
  const on: Maker = frame === 'agy' ? 'google' : 'claude';
  const lines = frame === 'lines';
  return (
    <ChatWindow title={lines ? undefined : <ChatMenu on={on} />} model={<ModelChip model={LAST[lines ? 'claude' : on]} effort="High" />}>
      <FirstTurn />
      {(on === 'google' || lines) && <>
        <Switched from={{ maker: 'claude', model: 'Opus 5.5' }} to={{ maker: 'google', model: 'Gemini 4 Neon' }} />
        <You text="Write the fixture in UTC, and run the test in two time zones." />
        <Reply>Done. The fixture builds its expiry with <Code>Date.UTC</Code>, and the login test now runs once in UTC and once in Los Angeles time. Both pass.</Reply>
      </>}
      {lines && <>
        <Switched from={{ maker: 'google', model: 'Gemini 4 Neon' }} to={{ maker: 'claude', model: 'Opus 5.5' }} />
        <You text="Review the change before I merge it." />
        <Reply>It reads well. One thing: the second time zone is hard-coded in the test, so a contributor in Los Angeles runs the same zone twice. Pick it from the list of zones that differ from the machine’s own.</Reply>
      </>}
    </ChatWindow>
  );
}
