import { COMPACTING_STATUS, type Item } from '@/lib/store';
import { isComputerUse } from '@/lib/computer-use';
import { MESSAGE_CHAT_TOOL, SEND_TOOL } from './chat-text';
import {
  CODE_TOOL, FORGET_TOOL, LOOK_TOOL, READ_CHAT_TOOL, RECALL_TOOL, REMEMBER_TOOL, SHOW_FILE_TOOL, SHOW_TOOL, TASK_TOOL,
  isImageView, mcpInfo,
} from './tool-details';
import { activityScenes, type ActivityScene } from './turn-activity-marks';

type TurnActivity = { scene: ActivityScene; detail?: string; label?: string };
const workingScenes = Object.keys(activityScenes) as ActivityScene[];

/** A turn keeps its pick as the clock ticks and when its stopped status renders. */
export function workingScene(key: string, startedAt: number): ActivityScene {
  const seed = `${key}:${startedAt}`;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619);
  return workingScenes[((hash ^ (hash >>> 16)) >>> 0) % workingScenes.length];
}

const toolScenes = new Map<string, ActivityScene>([
  ['Read', 'lamp'], ['Glob', 'drawer'], ['Grep', 'flashlight'],
  ['WebSearch', 'radio'], ['WebFetch', 'book'],
  ['Write', 'typewriter'], ['Edit', 'sewing'], ['MultiEdit', 'wrench'], ['NotebookEdit', 'notebook'],
  ['BashOutput', 'scanner'], ['KillShell', 'switch'], ['KillBash', 'switch'],
  ['Agent', 'walkie'], ['Task', 'walkie'], ['TodoWrite', 'clipboard'], ['Skill', 'recipe'],
  ['Permissions', 'keycard'], ['ListMcpResourcesTool', 'shelf'], ['ReadMcpResourceTool', 'receipt'],
  ['ImageGeneration', 'brush'], [CODE_TOOL, 'mixer'], [SHOW_TOOL, 'blocks'], [TASK_TOOL, 'toolbox'], [SHOW_FILE_TOOL, 'lamp'],
  [RECALL_TOOL, 'keys'], [REMEMBER_TOOL, 'jar'], [FORGET_TOOL, 'eraser'],
]);

// Recognize direct invocations only. A pipeline, wrapper or script body gets the generic command status.
const directCommands: [RegExp, ActivityScene][] = [
  [/^(?:(?:npm|pnpm|yarn|bun) (?:run )?test|node --test|pytest|cargo test|go test)(?:\s|$)/, 'calculator'],
  [/^(?:(?:npm|pnpm|yarn|bun) (?:run )?build|vite build|cargo build|go build)(?:\s|$)/, 'oven'],
  [/^(?:(?:npm|pnpm|yarn|bun) (?:install|add)|npm ci|pip3? install|uv (?:add|sync))(?:\s|$)/, 'packages'],
  [/^git (?:diff|status)(?:\s|$)/, 'switchboard'],
];

function commandScene(input: Record<string, unknown>): ActivityScene {
  const command = typeof input.command === 'string' ? input.command.trim() : '';
  if (/[;&|<>\x60$\r\n]/.test(command) || /(?:^|\s)(?:--help|--version|--dry-run|-h)(?:\s|$)/.test(command)) return 'bicycle';
  return directCommands.find(([pattern]) => pattern.test(command))?.[1] ?? 'bicycle';
}

function toolScene(name: string, input: Record<string, unknown>): TurnActivity | undefined {
  if (isImageView(name, input)) return { scene: 'picture' };
  if ((name === 'Edit' || name === 'MultiEdit') && input.deleted === true) return { scene: 'scissors' };
  if (name === 'Bash') return { scene: commandScene(input) };
  if (name === LOOK_TOOL) return { scene: input.window ? 'monitor' : 'camera' };
  if (name === READ_CHAT_TOOL) return { scene: typeof input.chat === 'string' && input.chat.trim() ? 'envelope' : 'album' };
  if (name === MESSAGE_CHAT_TOOL) return { scene: 'phone' };
  if (name === SEND_TOOL) return { scene: typeof input.message === 'string' && input.message.trim() ? 'phone' : 'pager' };
  const scene = toolScenes.get(name);
  if (scene) return { scene };
  if (name.startsWith('mcp__') && !name.startsWith('mcp__canopy_') && !name.startsWith('mcp__visualize__')) {
    const { app } = mcpInfo(name, input);
    return { scene: 'plug', detail: app ? `Using ${app}` : undefined };
  }
  return undefined;
}

function currentPhase(items: readonly Item[]): TurnActivity | null | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item.t === 'assistant' && item.streaming) return { scene: 'keyboard' };
    if (item.t === 'thinking' && item.streaming) return { scene: 'abacus' };
    if (item.t !== 'tool' || (item.status !== 'running' && item.status !== 'approval')) continue;

    // The Computer Use step draws its own live action and clock.
    if (isComputerUse(item.name)) return null;
    if (item.status === 'approval') return { scene: 'lock' };

    const calls = item.calls ?? [];
    for (let j = calls.length - 1; j >= 0; j--) {
      const call = calls[j];
      if (call.status === 'approval') return { scene: 'lock' };
      if (call.status === 'running') return toolScene(call.name, call.input) ?? { scene: 'mixer' };
    }
    return toolScene(item.name, item.input);
  }
}

/** The sketch stays with the turn while its tooltip describes the active step. */
export function currentActivity(items: readonly Item[], status: string, key: string, startedAt: number): TurnActivity | null {
  if (status === COMPACTING_STATUS) return { scene: 'suitcase', detail: COMPACTING_STATUS };
  if (status === 'Reviewing') return { scene: workingScene(key, startedAt), detail: status };

  const phase = currentPhase(items);
  if (phase === null) return null;
  if (phase?.scene === 'lock') return { scene: 'lock', label: 'Waiting for approval' };
  return {
    scene: workingScene(key, startedAt),
    detail: phase ? phase.detail ?? activityScenes[phase.scene].detail : 'Working',
  };
}
