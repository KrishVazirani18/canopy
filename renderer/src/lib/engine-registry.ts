// The engines Canopy drives, window side: the one place that knows how many there are and what differs between them
//. Main has its own copy (src/core/engines.mjs) with the same ids, makers and names.
//
// An engine is the tool that runs a chat: Claude Code, Codex, Antigravity. Its maker is who makes the models it runs:
// Claude, OpenAI, Google. A chat belongs to one engine for life. What differs between engines is data here, read
// through the helpers below, so nothing else asks `engine === 'codex' ? … : …`.
//
// Claude Code is the engine a chat is on when nothing says otherwise. It is the one Canopy runs through its own SDK,
// so its ways are the window's defaults: its picks are the top level of lib/choices.ts, its slash commands and screens
// are the ones Canopy knows. Every other engine is driven through Canopy's own session for that tool and reports such
// things itself. Code that asks "is this Claude Code?" says `engine === 'claude'` in so many words.
//
// Which engines are here is a fact about the Mac (`presentEngines`): the tool was found. Antigravity is found only
// once main says where `agy` is, which no main does yet, so for now the window looks exactly as it did with two.
//
// No imports and nothing that throws: a plain node test runs this file as it is (src/core/test/unit/engine-registry.test.mjs).

export type Engine = 'claude' | 'codex' | 'antigravity';
export type Maker = 'claude' | 'openai' | 'google';

export type EngineInfo = {
  id: Engine;
  maker: Maker;
  /** The tool, by its own name: "Claude Code", "Codex", "Antigravity". */
  tool: string;
  /** The maker as the model menu and "Move to …" say it: "Claude", "OpenAI". */
  makerName: string;
  /** What its accounts and chats are called in a notice, the launch prompt and the Usage tab: "Claude", "Codex". */
  short: string;
  /** Whose API keys and list prices these are: "Anthropic", "OpenAI", "Google". */
  company: string;
  /** Where your picks for its models are kept in lib/choices.ts: null for the top level (Claude's, as they always were). */
  picks: 'codex' | 'antigravity' | null;
  /** Its chats have the tool's own terminal: the Terminal tab, ⌘J, Open in Terminal. */
  terminal: boolean;
  /** Canopy's Code Mode, and the slash command that turns it on and off, work in its chats. */
  codeMode: boolean;
  /** Canopy's workflows run in its chats. */
  workflows: boolean;
  /** How its own sign-in shows: in a sheet with the tool's terminal sign-in, or in the browser. */
  signIn: 'sheet' | 'browser';
  /** The Settings section its accounts open at (lib/signin.ts `openAccounts`). */
  settings: string;
  /** Where main's EnvInfo says the tool is on this Mac, and the version it reported. Empty or missing: not found. */
  pathKey: 'claudePath' | 'codexPath' | 'agyPath';
  versionKey: 'version' | 'codexVersion' | 'agyVersion';
  /** Onboarding's "Setting Things Up" finds it and installs it when it is missing. Never Antigravity: that one is only
   *  ever installed when someone chooses it. */
  setup: boolean;
  /** Settings → Chats → Import past chats can add its chats from this Mac (Antigravity's: the ones agy lists, shown
   *  only while agy is on this Mac). */
  imports: boolean;
  /** Where the dollars of an account billed per use come from: the tool says (`reported`), or Canopy works them out
   *  from its tokens at the company's list prices (`tokens`). */
  cost: 'reported' | 'tokens';
};

export const ENGINES: Readonly<Record<Engine, Readonly<EngineInfo>>> = Object.freeze({
  claude: Object.freeze({
    id: 'claude', maker: 'claude', tool: 'Claude Code', makerName: 'Claude', short: 'Claude', company: 'Anthropic', picks: null,
    terminal: true, codeMode: true, workflows: true, signIn: 'sheet', settings: 'claude', pathKey: 'claudePath', versionKey: 'version',
    setup: true, imports: true, cost: 'reported',
  }),
  codex: Object.freeze({
    id: 'codex', maker: 'openai', tool: 'Codex', makerName: 'OpenAI', short: 'Codex', company: 'OpenAI', picks: 'codex',
    terminal: false, codeMode: false, workflows: false, signIn: 'browser', settings: 'codex', pathKey: 'codexPath', versionKey: 'codexVersion',
    setup: true, imports: true, cost: 'tokens',
  }),
  // How Google's maker reads on screen is still to be settled in the Playground mock; until then, "Antigravity" wherever a
  // person reads it.
  antigravity: Object.freeze({
    id: 'antigravity', maker: 'google', tool: 'Antigravity', makerName: 'Antigravity', short: 'Antigravity', company: 'Google', picks: 'antigravity',
    terminal: false, codeMode: false, workflows: false, signIn: 'browser', settings: 'antigravity', pathKey: 'agyPath', versionKey: 'agyVersion',
    setup: false, imports: true, cost: 'tokens',
  }),
});

/** Every engine, in the order the window lists them: Claude Code's first. */
export const ENGINE_IDS: readonly Engine[] = Object.freeze(['claude', 'codex', 'antigravity'] as Engine[]);
/** Every maker, in the same order. */
export const MAKER_IDS: readonly Maker[] = Object.freeze(ENGINE_IDS.map((e) => ENGINES[e].maker));

export const isEngine = (v: unknown): v is Engine => typeof v === 'string' && (ENGINE_IDS as readonly string[]).includes(v);
export const isMaker = (v: unknown): v is Maker => typeof v === 'string' && (MAKER_IDS as readonly string[]).includes(v);

/** The maker of an engine's models. Anything that is not an engine reads as Claude's, as a chat that says nothing is. */
export const makerOf = (engine: unknown): Maker => (isEngine(engine) ? ENGINES[engine].maker : 'claude');
/** The engine that runs a maker's models. Anything that is not a maker reads as Claude Code. */
export const engineOfMaker = (maker: unknown): Engine => ENGINE_IDS.find((e) => ENGINES[e].maker === maker) ?? 'claude';
/** The tool's own name: "Claude Code", "Codex", "Antigravity". */
export const toolName = (engine: unknown): string => ENGINES[isEngine(engine) ? engine : 'claude'].tool;

/**
 * The engines other than this one among `present`, in the registry's order. With two engines here that is one, which
 * is why "the other maker" reads as it always did.
 */
export function otherEngines(engine: unknown, present: readonly unknown[] = ENGINE_IDS): Engine[] {
  const here = Array.isArray(present) ? present : [];
  return ENGINE_IDS.filter((e) => e !== engine && here.includes(e));
}

/**
 * The engines found on this Mac, from what main says about it (EnvInfo): Claude Code where `claudePath` is, Codex
 * where `codexPath` is, Antigravity where `agyPath` is (a field main does not send yet: never, for now).
 */
export function presentEngines(env: Partial<Record<EngineInfo['pathKey'], unknown>> | null | undefined): Engine[] {
  return ENGINE_IDS.filter((e) => { const p = env?.[ENGINES[e].pathKey]; return typeof p === 'string' && p.length > 0; });
}

/** The engines that have rows in a list of models (or anything else that says its engine). */
export function enginesIn(list: readonly unknown[] | null | undefined): Engine[] {
  const rows = Array.isArray(list) ? list : [];
  return ENGINE_IDS.filter((e) => rows.some((r) => !!r && typeof r === 'object' && (r as { engine?: unknown }).engine === e));
}
