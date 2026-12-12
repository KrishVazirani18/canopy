// Matching is local. Expand concepts only when looking things up. Never let synonyms, a
// folder name, or approximate code matches authorize the replacement or removal of a note.
export const STOP = new Set(('a an and are as at be but by do does for from has have how i if in is it its my no not of on or our so that the their them then there ' +
  'these they this to use uses used using was we what when where which who why will with you your user users always never should prefer prefers').split(' '));
const VERSION = /^v?\d+(?:\.\d+)+(?:[-+][\w.-]+)?$/;
const TOKEN = /v?\d+(?:\.\d+)+(?:[-+][\w.-]+)?|[\p{L}\p{N}_]+(?:\+\+|#)?/gu;
const normalize = (s) => String(s ?? '').normalize('NFKC').toLowerCase();
const numeric = (s) => /\d/.test(s);

export function words(text) {
  const out = [];
  for (const w of normalize(text).match(TOKEN) ?? []) {
    if (STOP.has(w) || (w.length < 2 && /^[a-z]$/.test(w))) continue;
    if (VERSION.test(w)) out.push(w.replace(/^v/, ''));
    else out.push(w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
  }
  return out;
}

export const negative = (s) => /\b(?:no|not|never|without|avoid|cannot|[a-z]+n['’]?t|forbid(?:den)?)\b|不|禁止/i.test(s);
export const numbers = (s) => (normalize(s).match(TOKEN) ?? []).filter(numeric).map((w) => w.replace(/^v(?=\d+\.)/, ''));
export const titleKey = (s) => (normalize(s).match(TOKEN) ?? []).join(' ') || normalize(s).trim();
export const matchesWord = (w, q) => w === q || (!numeric(w) && !numeric(q) && Math.min(w.length, q.length) >= 4 && (w.startsWith(q) || q.startsWith(w)));

// A change of polarity, version or condition calls for an explicit correction.
export function alike(a, b) {
  if (negative(a) !== negative(b) || numbers(a).join() !== numbers(b).join()) return 0;
  // Set overlap alone loses direction in "use X, not Y" or "X before Y".
  if (negative(a) || /\b(?:before|after|over|instead|rather|except|unless)\b/i.test(a + ' ' + b)) {
    if (words(a).join(' ') !== words(b).join(' ')) return 0;
  }
  const guards = (t) => normalize(t).match(/\b(?:unless|except|only|if|until|before|after|instead)\b/g)?.join();
  if (guards(a) !== guards(b)) return 0;
  const A = new Set(words(a));
  const B = new Set(words(b));
  if (Math.min(A.size, B.size) < 3) return 0;
  let both = 0;
  for (const w of A) if (B.has(w)) both += 1;
  return both / (A.size + B.size - both);
}

// Small, symmetric vocabulary for common actions. Treat a version as a single identifier.
const groups = [
  'chat conversation thread', 'queue queued queuing queueing', 'import imported importing migrate migrated',
  'release releasing ship shipping publish publishing', 'push pushing pushed',
  'deploy deployed deploying deployment', 'merge merged merging', 'commit committing',
  'delete deleting remove removing removal', 'directory folder', 'repository repo',
  'email mail', 'answer reply response replie', 'color colour', 'theme appearance',
  'package dependency dependencie', 'install installing installation', 'schedule scheduling', 'test testing tested',
];
const aliases = new Map(groups.flatMap((g) => g.split(' ').map((w) => [w, g.split(' ')[0]])));
const filler = new Set('can could would please help need want here about now go get tell show make let look find give again like earlier old did last previous same continue start work project app thing file change'.split(' '));
export function terms(text) {
  const input = normalize(text).replace(/\bbring (?:them |it )?in\b/g, 'import').replace(/\btime zones?\b/g, 'timezone');
  return new Set(words(input).filter((w) => !filler.has(w)).map((w) => aliases.get(w) ?? w));
}

// Manual recall tolerates prefixes. Automatic retrieval should abstain on a lone
// generic overlap, especially for long requests with many possible matches.
export function matchScore(asked, n, automatic = false) {
  if (!asked.size) return 0;
  const title = terms(n.title);
  const body = terms(n.text);
  const trigger = terms(n.trigger);
  const tokens = new Set([...title, ...body, ...trigger]);
  const triggered = [...trigger].some((w) => asked.has(w));
  if (automatic && trigger.size && !triggered) return 0;
  const versions = [...asked].filter((w) => VERSION.test(w));
  if (versions.length && [...tokens].some((w) => VERSION.test(w)) && !versions.some((v) => tokens.has(v))) return 0;
  let hits = 0;
  let weight = 0;
  let specific = false;
  for (const q of asked) {
    const exact = tokens.has(q);
    if (!exact && (automatic || ![...tokens].some((w) => matchesWord(w, q)))) continue;
    hits++;
    const key = exact && (VERSION.test(q) || /[_#]|\+\+|\d.*[a-z]|[a-z].*\d/.test(q));
    specific ||= key;
    weight += (exact ? 2 : 1) + (title.has(q) || trigger.has(q) ? 3 : 0) + (body.has(q) ? 1 : 0) + (key ? 6 : 0);
  }
  if (!hits) return 0;
  if (automatic && !triggered && !specific && hits < 2 && (weight < 5 || asked.size > 3)) return 0;
  return weight * (hits / asked.size);
}
