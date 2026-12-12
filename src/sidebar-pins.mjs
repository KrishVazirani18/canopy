import { isSessionId } from './core/env.mjs';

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
