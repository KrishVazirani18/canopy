// The engines Canopy drives: Claude Code, Codex and Antigravity. The only file in the main process that knows how many
// there are and what each is called; everything else asks here instead of writing `engine === 'codex' ? … : …`.
//
//   ENGINE_IDS               the engine ids, in the order they are listed (Claude first)
//   ENGINES                  one description per engine (below)
//   ACCOUNT_ENGINES          the engines Canopy keeps accounts for (src/core/accounts.mjs)
//   isEngine(v)              is `v` an engine id
//   engineFrom(v)            the engine `v` names, Claude's when it names none
//   makerOf / engineOfMaker  engine id <-> maker id ('claude', 'openai', 'google')
//   toolName(engine)         'Claude Code', 'Codex', 'Antigravity'
//   toolPath(engine, env)    where the environment check found that engine's tool, or null
//   missingTool(engine, env) why a chat on that engine cannot open on this Mac ('Codex is not installed.'), or null
//
// A chat runs on one engine for life. Claude Code was the first, so a Claude chat's session never says which engine
// it is, and anything that is not an engine id (nothing said, an old saved value, a typo) is read as Claude's.
//
// Each engine:
//   id          its id, as chats, accounts, usage and state.json name it
//   maker       who makes its models, as the model menu groups them
//   makerName   the maker as a person reads it
//   tool        the tool Canopy drives, as a person reads it
//   agent       what the one answering in a chat is called in a sentence: "Claude has a question for you"
//   bin         the tool's command
//   pathKey     where the environment check keeps the tool's path (main's `envInfo`)
//   accounts    Canopy keeps a list of accounts for it (all three: Antigravity's are agy's own Google sign-in and
//               pasted Gemini API keys, src/core/accounts-agy.mjs)
//
// Contract: pure data and tiny functions, nothing imported, nothing throws. The window has its own copy
// (renderer/src/lib/engine-registry.ts): the two are changed together.

/** @typedef {'claude' | 'codex' | 'antigravity'} EngineId */
/** @typedef {'claude' | 'openai' | 'google'} MakerId */
/**
 * @typedef {{ id: EngineId, maker: MakerId, makerName: string, tool: string, agent: string, bin: string,
 *   pathKey: string, accounts: boolean }} Engine
 */

/** @type {readonly EngineId[]} */
export const ENGINE_IDS = Object.freeze(['claude', 'codex', 'antigravity']);

/** @type {Readonly<Record<EngineId, Readonly<Engine>>>} */
export const ENGINES = Object.freeze({
  claude: Object.freeze({ id: 'claude', maker: 'claude', makerName: 'Claude', tool: 'Claude Code', agent: 'Claude', bin: 'claude', pathKey: 'claudePath', accounts: true }),
  codex: Object.freeze({ id: 'codex', maker: 'openai', makerName: 'OpenAI', tool: 'Codex', agent: 'Codex', bin: 'codex', pathKey: 'codexPath', accounts: true }),
  // How Google reads in the model menu and "Move to …" is still to be decided; until then it is Antigravity everywhere.
  antigravity: Object.freeze({ id: 'antigravity', maker: 'google', makerName: 'Antigravity', tool: 'Antigravity', agent: 'Antigravity', bin: 'agy', pathKey: 'agyPath', accounts: true }),
});

/** The engine a chat runs on when nothing says otherwise. */
export const DEFAULT_ENGINE = 'claude';

/** @type {readonly EngineId[]} */
export const ACCOUNT_ENGINES = Object.freeze(ENGINE_IDS.filter((e) => ENGINES[e].accounts));

/** @returns {v is EngineId} */
export const isEngine = (v) => typeof v === 'string' && ENGINE_IDS.includes(/** @type {EngineId} */ (v));

/** The engine `v` names; Claude's for anything else. @returns {EngineId} */
export const engineFrom = (v) => (isEngine(v) ? v : DEFAULT_ENGINE);

/** The maker of an engine's models, or null for what is not an engine. @returns {MakerId | null} */
export const makerOf = (engine) => (isEngine(engine) ? ENGINES[engine].maker : null);

/** The engine whose models a maker makes, or null for what is not a maker. @returns {EngineId | null} */
export const engineOfMaker = (maker) => ENGINE_IDS.find((e) => ENGINES[e].maker === maker) ?? null;

/** The tool an engine drives, as a person reads it, or null for what is not an engine. */
export const toolName = (engine) => (isEngine(engine) ? ENGINES[engine].tool : null);

/**
 * Where the environment check found an engine's tool (`env`: main's `envInfo`, with `claudePath`, `codexPath`, …),
 * or null when it is not on this Mac. Anything that is not an engine is asked about as Claude's.
 * @returns {string | null}
 */
export function toolPath(engine, env) {
  const p = env?.[ENGINES[engineFrom(engine)].pathKey];
  return typeof p === 'string' && p ? p : null;
}

/**
 * Why a chat on `engine` cannot open on this Mac, or null when it can. Only the tool of the chat's own engine has to
 * be there: a Mac with only Codex opens Codex chats, and a Claude chat still needs Claude Code.
 * @returns {string | null}
 */
export function missingTool(engine, env) {
  return toolPath(engine, env) ? null : `${ENGINES[engineFrom(engine)].tool} is not installed.`;
}
