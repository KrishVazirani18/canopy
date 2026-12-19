import { fileName } from './path-keys.mjs';

// ---- one background agent, for its card in the agents drawer ----
const STEP_VERB = { WebSearch: 'Searched', WebFetch: 'Read', Read: 'Read', Grep: 'Searched the code for', Glob: 'Found files', Bash: 'Ran', Edit: 'Edited', MultiEdit: 'Edited', Write: 'Wrote', Task: 'Started an agent', Agent: 'Started an agent', TodoWrite: 'Updated its to-do list' };
const stepDetail = (input) => String(input?.description ?? input?.query ?? input?.url ?? input?.file_path ?? input?.pattern ?? input?.command ?? input?.prompt ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
const base = (p) => fileName(p);
/** One step in words: "Read pricing.html", "Ran npm test", "Searched the web for …". */
function stepWords(name, input) {
  if (name === 'WebSearch') return `Searched the web for ${stepDetail(input)}`;
  if (['Read', 'Edit', 'MultiEdit', 'Write'].includes(name)) return `${STEP_VERB[name]} ${base(input?.file_path) || 'a file'}`;
  // A command's description is already a phrase ("Fix last line reference"); a bare command reads "Ran npm test".
  if (name === 'Bash') { const d = String(input?.description ?? '').trim(); return d ? d.slice(0, 120) : `Ran ${stepDetail({ command: input?.command }) || 'a command'}`; }
  if (name === 'mcp__canopy__run') return String(input.description || 'Ran a script').slice(0, 120);
  if (String(name).startsWith('mcp__')) return `Used ${String(name).split('__')[1] ?? 'a connector'}${stepDetail(input) ? `: ${stepDetail(input)}` : ''}`;
  const verb = STEP_VERB[name] ?? `Used ${name}`;
  const d = stepDetail(input);
  return d && name !== 'TodoWrite' ? `${verb} ${d}` : verb;
}

const CAP = 32_000;
const clip = (s) => s.length <= CAP ? s : s.slice(0, CAP / 2) + '\n… [truncated] …\n' + s.slice(-CAP / 2);

// Keep the original input shape for the normal tool renderer. Large inputs get an explicitly clipped text preview.
function detailInput(input) {
  const json = JSON.stringify(input);
  return json.length > CAP ? { inputPreview: clip(json) } : { input };
}

export function agentActivity(selected) {
  const steps = new Map();
  let detail = null, output = null, result = null, startedAt = null, lastAt = null;
  return {
    stamp(at) {
      startedAt = startedAt == null ? at : Math.min(startedAt, at);
      lastAt = lastAt == null ? at : Math.max(lastAt, at);
    },
    start(id, name, input, at) {
      if (typeof name !== 'string' || name === 'StructuredOutput') return;
      const key = id || `legacy-${steps.size}`;
      input = input && typeof input === 'object' ? input : {};
      const previous = steps.get(key);
      steps.set(key, { id: key, text: stepWords(name, input), at: at ?? previous?.at ?? null });
      if (key === selected) detail = { id: key, tool: name, ...detailInput(input) };
    },
    finish(id, text, failed) {
      if (id && id === selected) output = { result: clip(String(text ?? '')), failed: !!failed };
    },
    outputSoFar(text) {
      if (detail && !output && text) output = { result: clip(text) };
    },
    report(text) { if (typeof text === 'string' && text.trim()) result = text.trim().slice(0, 20_000); },
    snapshot(limit = 300) {
      return { steps: [...steps.values()].slice(-limit), total: steps.size, startedAt, lastAt, result,
        detail: detail && { ...detail, ...output } };
    },
  };
}
