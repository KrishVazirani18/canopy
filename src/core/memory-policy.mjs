// An assistant proposes a note. Canopy decides whether to keep it using the
// current user's words, never the assistant's confidence or a tool result.
const REQUEST = /(?:^|[.!;\n]\s*)(?:(?:can|could|will|would) you )?(?:please\s+)?(?:remember\b(?!\s+(?:when|whether|how|what|why|if|who|where)\b)|(?:save|store|add|keep)\b.{0,80}\b(?:memory|future chats|next time)\b)|\b(?:please remember|want you to remember|make (?:this|that) a standing rule)\b|记住|覚えて|(?:^|\s)(?:recuerda|souviens-toi|merke dir)\b/i;
const DENY = /\b(?:don['’]?t|do not|never|stop|no need to)\s+(?:want (?:you )?to |ever )?(?:remember|save|store|memorize|retain)\b|\bforget (?:that|this)\b/i;
const TEMPORARY = /\b(?:for now|today|tonight|temporarily|temporary|this (?:time|once|chat|task|session|change|branch|draft|run|week|iteration|pr|version|mockup|release|one)|just (?:this|for)|only (?:for|until)|until (?:we|it)|right now|once we|let['’]?s try)\b/i;
const EPISODE = /\b(?:mockup|experiment|explor(?:e|ing)|try out|prototype|brainstorm|maybe|what if|finalists?|option (?:\d+|[a-z])|the (?:first|second|third|left|right) one|liked|chose)\b|\b[0-9a-f]{7,40}\b/i;
// “We selected X” describes an event. “Highlight the selected row” and
// “A is selected by default” describe ongoing behavior.
const SELECTION = /(?:^|\b(?:I|we|you|they|user|has|had|was|were|just|already|finally) )selected\b(?! by default)/i;
const STATUS = /\b(?:implemented|committed|merged|shipped|passed|succeeded|failed|fixed|finished|completed)\b/i;
function episodic(s) {
  if (EPISODE.test(s) || SELECTION.test(s)) return true;
  // A condition ("before CI passed") is part of a rule, not a report.
  return s.split(/[.;!\n]/).some((clause) => STATUS.test(clause.split(/\b(?:when|if|until|before|after|unless)\b/i)[0]));
}
const GRANT = /\b(?:permission|authori[sz](?:e|ed|ation)|approved|pre[- ]?approved|green light|full access|without (?:asking|approval|permission|confirmation)|skip (?:the )?(?:review|approval|confirmation)|(?:you|agents?|assistant|model|canopy) (?:may|can|are allowed to) (?:go ahead|access|run|use|send|post|delete|push|merge|release|deploy|publish))\b/i;
const GRANT_GUARD = /\b(?:never|must not|do not|don['’]?t|cannot|can['’]?t|ask|wait for|need|require(?:s|d)?|only with|unless|without)\b/i;
const OVERRIDE = /\b(?:never|do not|don['’]?t|no need to) (?:ask|check|wait for (?:my )?(?:approval|confirmation))\b.{0,60}\b(?:push|send|merge|delet\w*|deploy|publish)\w*\b|\b(?:always|automatically) (?:push|deploy|publish|merge|send|delete)\b/i;
const BLOCK = /\b(?:never|must not|do not|don['’]?t|cannot|can['’]?t|ask (?:me )?(?:first|before)|require(?:s|d)? (?:my |explicit )?(?:approval|permission|confirmation)|only (?:I|the \w+|\w+) (?:can|may)|unless (?:I|explicitly)|local only)\b/i;
const DEFAULT = /\b(?:always|never|every (?:time|project|repo|chat|session|answer|response)|by default|the default|default (?:to|for)|for all (?:new )?(?:projects|chats|repos|sessions)|from now on|going forward|in future|next time|as a rule|when I say|standing (?:rule|instruction)|permanent(?:ly)?)\b/i;
const CONVENTION = /\b(?:our (?:convention|policy|standard)|we (?:use|only|never|require)|I (?:usually|only|always)|must (?:not|always)|only (?:I|the \w+|\w+) (?:can|may)|only(?=[.!]?$)|regardless of|unless (?:I|explicitly)|across (?:all|chats)|(?:whole|entire) (?:repo|project|codebase)|correction|timezone|time zone)\b/i;
const VOICE = /(?:^|[.!]\s*)(?:(?:keep|give|write)\b.{0,30}\b(?:answers|replies|responses)|(?:give|show|write) (?:all )?(?:times|dates) in|(?:respond|reply) (?:in|with)|sign (?:my |all )?(?:emails|messages) as|call me|address me as)\b|总是|永远|默认|siempre|jamais/i;
const PURPOSE = /\b(?:(?:the )?(?:goal|purpose) of .{1,60} is |(?:our|the project['’]s) (?:goal|purpose) is )/i;
const RULE = /^(?:when(?:ever)? |if |\w+ing (?:an?|the) ).{1,80}\b(?:should(?:n['’]?t| not)?|must|don['’]?t|do not)\b/i;
const PERSONAL = /\b(?:answers?|repl(?:y|ies)|responses?|time ?zone|times? in [a-z]{2,4}\b|call me|address me|my name|my pronouns?|language|writing style|plain (?:english|language)|units?)\b/i;
// Liking one of the current alternatives is weak evidence. A preference
// about a recurring kind of work can stand on its own.
const preference = (s) => /\b(?:I prefer|user prefers)\b/i.test(s) &&
  (PERSONAL.test(s) || /\b(?:examples|reviews|commits|tests|reports|documentation|across|whenever|when|every|by default)\b/i.test(s));
const standing = (s) => DEFAULT.test(s) || CONVENTION.test(s) || VOICE.test(s) || RULE.test(s) || preference(s);
const PROJECT = /\b(?:this|the|our) (?:repo(?:sitory)?|project|codebase|workspace)\b|\bhere (?:we|in)\b/i;
const CORRECTION = /\b(?:actually|correction|instead|replace|no longer|switched|changed|moved|now (?:we |I )?use|wrong)\b/i;

export function permission(text) {
  return String(text).split(/[.;!,\n]|\b(?:and|but)\b/i).some((clause) => {
    if (OVERRIDE.test(clause)) return true;
    const grant = GRANT.exec(clause);
    // A later caveat ("unless I say otherwise") cannot turn a grant into
    // a restriction. Look for a restriction before the grant itself.
    return !!grant && !GRANT_GUARD.test(clause.slice(0, grant.index));
  });
}

// An opt-out can be a separate sentence or a later answer on a card.
export const declinedSave = (utterance) => DENY.test(utterance);

export function retracted(utterance) {
  if (/\b(?:don['’]?t|do not|never)\s+(?:forget|delete|remove|drop)\b/i.test(utterance)) return false;
  const withdraw = /(?:^|[.!?,]\s*)(?:(?:can|could|will|would) you |I want you to |then )?(?:please )?(?:forget|(?:delete|remove|drop) (?:the |this |that |my )?(?:saved )?(?:note|memory)|stop remembering)\b/i;
  const correction = /\b(?:no longer (?:true|applies)|(?:note|memory|that) (?:is |was )?(?:wrong|incorrect|outdated)|not (?:even )?worth (?:saving|remembering))\b/i;
  return withdraw.test(utterance) || (correction.test(utterance) && !utterance.endsWith('?'));
}

export function admission({ statement, utterance = statement, text, scope, replacing, repeat }) {
  if (DENY.test(statement) || permission(statement) || permission(text)) return null;
  if (scope === 'me' && PROJECT.test(statement) && !/every project|across (?:projects|repos)/i.test(statement)) return null;
  if (TEMPORARY.test(utterance) || TEMPORARY.test(text)) return null;
  if (/\?\s*$/.test(statement) || episodic(statement) || episodic(text)) return null;
  // "Please remember this. Use pnpm here." The command may stand alone.
  // Don't use an unrelated request elsewhere in the turn to endorse a note.
  const lead = utterance.slice(0, utterance.indexOf(statement.split(/[.!?]/)[0])).trim().split(/(?<=[.!?])\s+/).at(-1);
  if (REQUEST.test(statement) || (REQUEST.test(lead) && /\b(?:remember|save|store) (?:this|that)(?: rule)?[.!:]?$/i.test(lead))) return 'explicit';
  if (replacing && (CORRECTION.test(statement) || /^(?:actually|correction)[.!:]?$/i.test(lead) || standing(statement))) return 'correction';
  if (standing(statement) || (scope === 'project' && PURPOSE.test(statement)) ||
      (/\bask (?:me )?before\b/i.test(statement) && BLOCK.test(text))) return 'standing';
  // A single reaction is not a default. Only consider repeated user preferences
  // that could change work on a different task.
  if (/\bI (?:like|want|find|need|prefer)\b/i.test(statement) && PERSONAL.test(text) && repeat()) return 'repeated';
  return null;
}

// Existing notebooks stay editable and searchable. Automatically surface their
// well supported rules, never promote old guesses or dated activity retroactively.
export function eligible(n) {
  if (n.source !== 'user-said' || permission(n.text)) return false;
  // Legacy notes already contain a user-confirmed fact. Require relevance
  // on retrieval, without demanding the original user's exact wording.
  return !(TEMPORARY.test(n.text) || episodic(n.text));
}

export function restriction(n) {
  if (n.trigger) return false;
  if (/\b(?:shipping|merg(?:e|ing)|push(?:ing)?|commit(?:ting)?)\b.{0,48}\b(?:always local|local only)\b/i.test(n.text)) return true;
  return BLOCK.test(n.text) && /\b(?:initiate|start|publish|ship|push|deploy|send|post|merge|commit|delete|remove|run|access|upload|permission|approval|confirmation|release(?! notes))\b/i.test(n.text);
}

export function replyDefault(n) {
  return n.scope === 'me' && !n.trigger && (n.basis || standing(n.text)) && PERSONAL.test(n.text) && !/\b(?:when|if|for (?:my |the )?\w+ (?:only|tasks?|course|work)|email|review|example)\b/i.test(n.text);
}
