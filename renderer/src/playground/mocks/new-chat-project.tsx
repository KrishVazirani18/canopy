import { useState } from 'react';
import { ChevronDownIcon, ChevronRightIcon, FolderIcon } from 'lucide-react';
import { NewChatGarden } from '@/components/canopy/new-chat-garden';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

export const title = 'New chat project';

const projects = ['Canopy', 'Canopy Website', 'Design System'];
const placements = [
  { id: 'header', label: 'In the header' },
  { id: 'composer', label: 'By the message box' },
] as const;

function ProjectPicker({ project, onPick }: { project: string; onPick: (project: string) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex h-7 min-w-0 items-center gap-1.5 rounded-md px-2 text-small text-muted-foreground hover:bg-accent hover:text-foreground data-[state=open]:bg-accent" aria-label={`Choose project, ${project || 'No project'}`}>
        <FolderIcon className="size-3.5 shrink-0" />
        <span className="truncate">{project || 'No project'}</span>
        <ChevronDownIcon className="size-3 shrink-0 text-faint" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-44">
        <DropdownMenuRadioGroup value={project} onValueChange={onPick}>
          {projects.map(name => <DropdownMenuRadioItem key={name} value={name}>{name}</DropdownMenuRadioItem>)}
          <DropdownMenuSeparator />
          <DropdownMenuRadioItem value="">No project</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export default function NewChatProject() {
  const [placement, setPlacement] = useState<(typeof placements)[number]['id']>('composer');
  const [project, setProject] = useState(projects[0]);
  const [draft, setDraft] = useState('');
  const picker = <ProjectPicker project={project} onPick={setProject} />;

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <nav aria-label="Project picker placement" className="flex h-11 shrink-0 items-center justify-center gap-1 border-b border-hairline px-3">
        {placements.map(({ id, label }) => (
          <button key={id} type="button" aria-pressed={placement === id} onClick={() => setPlacement(id)}
            className={cn('rounded-md px-2.5 py-1 text-small', placement === id ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground')}>
            {label}
          </button>
        ))}
      </nav>
      <div className="flex h-11 shrink-0 items-center justify-center gap-1.5 border-b border-hairline bg-sidebar px-4 text-ui">
        {placement === 'header' && <>{picker}<ChevronRightIcon className="size-3 shrink-0 text-faint" /></>}
        <span className="shrink-0 font-medium">New chat</span>
      </div>
      <div className="relative isolate flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden px-5 pb-16">
        <NewChatGarden paused />
        <h1 className="relative mb-8 text-center text-display">What are we working on?</h1>
        <div className="relative z-10 w-full max-w-[700px]">
          <div className="rounded-[20px] border border-hairline bg-card px-4 pt-3 pb-2 shadow-sm">
            <textarea rows={2} aria-label="Message draft" placeholder="Ask anything" value={draft} onChange={event => setDraft(event.target.value)}
              className="block w-full resize-none bg-transparent py-1 text-ui outline-none placeholder:text-faint" />
            <div className="flex h-8 items-center gap-2 text-small text-muted-foreground">
              <span>GPT-6.2 Sol</span><span className="text-faint">High</span>
            </div>
          </div>
          <div className="relative z-10 flex h-9 items-center px-1">
            {placement === 'composer' && picker}
          </div>
        </div>
      </div>
    </div>
  );
}
