import { isSessionId } from './core/env.mjs';

// List the current session of each pinned thread, and keep its older sessions in the provider caches
// so a chat can switch back even when its project is outside Projects.
export function resolveSidebarPins(ids, heads) {
  const pinned = new Set();
  for (const id of Array.isArray(ids) ? ids : []) {
    if (typeof id === 'string' && id) pinned.add(heads.get(id) ?? id);
  }
  const retained = new Set(pinned);
  const previousIds = new Map();
  for (const [id, head] of heads) {
    if (pinned.has(head)) retained.add(id);
    if (!previousIds.has(head)) previousIds.set(head, []);
    previousIds.get(head).push(id);
  }
  return { pinned, retained, previousIds };
}

// A pin can outlive its project row or fall outside the folder's latest 60 chats. Read just that
// session's metadata by ID. Keep the original working directory and leave its neighbours out.
export async function includePinnedClaude(sessions, pinned, { hidden, known, getSessionInfo }) {
  if (!pinned.size) return sessions;
  const listed = new Set(sessions.map(s => s.sessionId));
  const missing = [...pinned].filter(id => isSessionId(id) && !listed.has(id) && !hidden.has(id) && !known(id));
  const extra = await Promise.all(missing.map(async id => {
    try {
      const info = await getSessionInfo(id);
      return info?.sessionId === id && info.cwd ? info : null;
    } catch { return null; }
  }));
  return sessions.concat(extra.filter(Boolean));
}
