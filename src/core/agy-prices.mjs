// Google's list prices for the Gemini models Antigravity runs, so an Antigravity account that is billed per use (a
// Gemini API key, or a Google Cloud project) reads in dollars like a Codex or Claude one does. `agy` has no price to give (its `usage` call reports plan windows,
// and a turn reports only tokens), so the table is kept here, in this one file, and refreshed with Canopy.
//
// Two price lists, chosen by how the account is billed (agyBillingOf):
//   'api'    a Gemini API key: the Gemini API page, https://ai.google.dev/gemini-api/docs/pricing (it redirects to
//            https://aistudio.google.com/docs/pricing), read 2026-12-11. The table below.
//   'cloud'  agy signed in through a Google Cloud project (pay as you go): the Vertex AI / Agent Platform page,
//            https://cloud.google.com/vertex-ai/generative-ai/pricing (it redirects to
//            https://cloud.google.com/model-garden/pricing), read 2026-12-11. Global endpoint prices, listed after
//            the table. Where the two pages agree (every Gemini 4 and Flash price) they are the same numbers.
//
// The Gemini API table, Standard processing, Dollars per million tokens, Standard processing, text input:
//
//   model                          input   cached input   output
//   gemini-4-carbon                 4.00       0.20        20.00
//   gemini-4-argon (deprecated)     4.00       0.20        20.00   (routes to gemini-4-carbon from 2026-12-15)
//   gemini-4-neon                   3.00       0.15        15.00
//   gemini-4-hydrogen               1.50       0.075        7.50
//   gemini-3.8-flash                0.75       0.075        3.75   (doubles from 2027-01-01: 1.50, 0.15, 7.50)
//   gemini-3.6-flash                0.75       0.075        3.75   (doubles from 2027-01-01)
//   gemini-3.5-flash-lite           0.30       0.03         2.50
//   gemini-3.1-pro-preview          2.00       0.20        12.00   (over 200K prompt tokens: 4.00, 0.40, 18.00)
//   gemini-3.1-pro-preview-customtools   as gemini-3.1-pro-preview
//   gemini-3.1-flash-lite           0.25       0.025        1.50
//   gemini-3-flash-preview          0.50       0.05         3.00
//   gemini-2.5-flash-lite           0.10       0.01         0.40
//
// The Cloud list differs from the API one in these ways (Global endpoint; a non-global one costs 10% more, and which
// one agy uses is not something agy says, so Global is taken):
//   - it lists gemini-3.7-flash (0.75 / 0.075 / 3.75, doubling on 2027-01-01 like 3.8 and 3.6), which the API page
//     does not;
//   - agy's `gemini-3.1-pro` is the page's "Gemini 3.1 Pro Preview" (2.00 / 0.20 / 12.00; above 200K input tokens
//     every token is billed at 4.00 / 0.40 / 18.00, a tier this cannot see, as below);
//   - gemini-4-carbon and gemini-4-argon list no cache write price ("N/A"), so a write is billed as input;
//     gemini-4-neon and -hydrogen write at 1.25x input from 2027-01-12, as on the API page;
//   - gemini-4-carbon and -argon were half price (2.00 / 0.10 / 10.00) through 2026-11-30 as "50% credits back on net
//     spend": a credit on the bill, not a list price, so it is not applied here;
//   - gemini-pro-orchestrator ("Orchestrator") is on neither page: it is unpriced, never guessed.
// Models the Cloud page lists that the API table has (gemini-3.5-flash-lite, 3.1-flash-lite, 3-flash-preview,
// 2.5-flash-lite) are left out of its table: agy 1.5.29's Cloud project offers none of them, and a price is only
// written down for what was read.
//
// Thinking is output: the page says each output price includes thinking tokens, and agy counts them inside its
// output tokens already (`outputTokens` includes `thoughtTokens`), so output is billed once, at the output price.
// agy's input excludes the cached reads, which is the `cached` column. Cache writes cost nothing extra today; from
// 2027-01-12 the page says writes on every Gemini 4 model cost 1.25x the input price, which is applied from then.
// The page lists Priority at 1.8x and Batch and Flex at half. A turn does not say which it ran at, so Standard.
//
// What this cannot know, and so does not price: the long-prompt tier of gemini-3.1-pro-preview (it is per request,
// and Canopy sees a turn's total, which may be many requests, so the 200K-and-under price is used), audio, image and
// video input (dearer on some models; agy's chats are text), the Google Search grounding fee, cache storage, and any
// discount on the account. Models the page does not show in the part that was read (gemini-2.5-pro, -2.5-flash,
// -2.0-flash) are not in the table. Claude and GPT models in Antigravity's picker are not Google's to price, and a
// Gemini API key does not reach them. The figure is these list prices times the tokens agy reported, no more.
//
// A model that is not in the table has no price here: `agyCost` answers null, and its tokens are shown as tokens. A
// wrong price is never guessed from a model's name. The ids are the ones the page uses, which is also how agy 1.5.29's
// model option spells them (`gemini-4-hydrogen`; its `agy models` list adds the thinking level, handled below). An id
// agy spells in any other way is unpriced, never mispriced.

import { DEFAULT_ID } from './accounts-agy.mjs';

const PACIFIC_JAN_1_2027 = Date.UTC(2027, 0, 1, 8);
const PACIFIC_JAN_12_2027 = Date.UTC(2027, 0, 12, 8);

// `later`: the multiple of the price from 2027-01-01. `write`: what a cache write costs, as a multiple of input, from the date.
const row = (input, cached, output, { later = 1, writeFrom = Infinity } = {}) => ({ input, cached, output, later, writeFrom });
const G4 = { writeFrom: PACIFIC_JAN_12_2027 };
const API_PRICES = {
  'gemini-4-carbon': row(4, 0.2, 20, G4),
  'gemini-4-argon': row(4, 0.2, 20, G4),
  'gemini-4-neon': row(3, 0.15, 15, G4),
  'gemini-4-hydrogen': row(1.5, 0.075, 7.5, G4),
  'gemini-3.8-flash': row(0.75, 0.075, 3.75, { later: 2 }),
  'gemini-3.6-flash': row(0.75, 0.075, 3.75, { later: 2 }),
  'gemini-3.5-flash-lite': row(0.3, 0.03, 2.5),
  'gemini-3.1-pro-preview': row(2, 0.2, 12),
  'gemini-3.1-pro-preview-customtools': row(2, 0.2, 12),
  'gemini-3.1-flash-lite': row(0.25, 0.025, 1.5),
  'gemini-3-flash-preview': row(0.5, 0.05, 3),
  'gemini-2.5-flash-lite': row(0.1, 0.01, 0.4),
};

// What a Google Cloud project is billed (the Vertex AI page, Global endpoint). The ids are agy's: its `gemini-3.1-pro`
// is the page's Gemini 3.1 Pro Preview.
const C4 = { writeFrom: PACIFIC_JAN_12_2027 };
const CLOUD_PRICES = {
  'gemini-4-carbon': row(4, 0.2, 20),
  'gemini-4-argon': row(4, 0.2, 20),
  'gemini-4-neon': row(3, 0.15, 15, C4),
  'gemini-4-hydrogen': row(1.5, 0.075, 7.5, C4),
  'gemini-3.8-flash': row(0.75, 0.075, 3.75, { later: 2 }),
  'gemini-3.7-flash': row(0.75, 0.075, 3.75, { later: 2 }),
  'gemini-3.6-flash': row(0.75, 0.075, 3.75, { later: 2 }),
  'gemini-3.1-pro': row(2, 0.2, 12),
};
const TABLES = { api: API_PRICES, cloud: CLOUD_PRICES };

/** Where the prices are from, and when they were read. `url`: the Gemini API's (a key); `cloudUrl`: a Cloud project's. */
export const AGY_PRICES_SOURCE = { url: 'https://ai.google.dev/gemini-api/docs/pricing', cloudUrl: 'https://cloud.google.com/vertex-ai/generative-ai/pricing', read: '2026-12-11' };

/**
 * How a turn is billed: as it was noted when it ran (`billing`, from the account's sign-in then). A turn noted before
 * that uses the API list, or the Cloud list for a model only it has. agy's own sign-in is 'cloud' only when it is a
 * Google Cloud project; a Google plan, and a pasted Gemini key, use the API list.
 */
export const agyBillingOf = (accountId, billing = null, model = null) => {
  if (billing === 'cloud' || billing === 'api') return billing;
  return model && !agyPriced(model, 'api') && agyPriced(model, 'cloud') ? 'cloud' : 'api';
};
/** What to note for a turn on `account` (an accounts view row): 'cloud' for a Google Cloud project sign-in, else 'api'. */
export const agyBillingFor = (account) => (account?.via === 'cloud' ? 'cloud' : 'api');

// `agy models` and `session/new`'s `models` list a model with its thinking level in the id (`gemini-4-hydrogen-high`,
// `-xhigh`, `-medium`, `-low`); the model option and the pricing page say `gemini-4-hydrogen`. The level is not a
// different model and not a different price, so an id that is not in the table is looked up again without it. Only
// agy's own level words are dropped, and only when what is left is priced: nothing else is ever guessed.
const LEVEL = /-(?:low|medium|high|xhigh)$/;
const priceKey = (model, table) => {
  if (typeof model !== 'string') return null;
  if (Object.hasOwn(table, model)) return model;
  const bare = model.replace(LEVEL, '');
  return bare !== model && Object.hasOwn(table, bare) ? bare : null;
};
const tableOf = (billing) => (billing === 'cloud' ? TABLES.cloud : TABLES.api);

/** Whether a model has a price in the table (an id with agy's thinking level on the end counts as the model). `billing`: 'api' (default) or 'cloud'. */
export const agyPriced = (model, billing = 'api') => priceKey(model, tableOf(billing)) !== null;

/** Dollars per million tokens for a model: { input, cached, write, output }, or null when the page lists no price for it. */
export function agyRates(model, at = Date.now(), billing = 'api') {
  const table = tableOf(billing);
  const key = priceKey(model, table);
  if (!key) return null;
  const p = table[key];
  const times = at >= PACIFIC_JAN_1_2027 ? p.later : 1;
  const input = p.input * times;
  return { input, cached: p.cached * times, write: at >= p.writeFrom ? input * 1.25 : input, output: p.output * times };
}

const count = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/**
 * What a turn's tokens cost at list price, in dollars, or null when the model has no known price.
 * `use`: [input, cached input, input written to the cache, output], each counted once (the input is what was
 * neither read from the cache nor written to it; the output has the thinking in it).
 */
export function agyCost(model, use, at = Date.now(), billing = 'api') {
  const r = agyRates(model, at, billing);
  if (!r || !Array.isArray(use)) return null;
  return (count(use[0]) * r.input + count(use[1]) * r.cached + count(use[2]) * r.write + count(use[3]) * r.output) / 1e6;
}
