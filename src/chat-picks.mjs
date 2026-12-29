// The controls the renderer restores alongside the mode reported by the session.
export function chatPicks(settings) {
  const out = {};
  for (const key of ['model', 'effort']) {
    if (typeof settings?.[key] === 'string' && settings[key]) out[key] = settings[key];
  }
  for (const key of ['fast', 'ultracode']) {
    if (typeof settings?.[key] === 'boolean') out[key] = settings[key];
  }
  return out;
}

export function savedPicks(all, engine, id) {
  const row = id && all?.[id];
  return row?.engine === engine ? sessionPicks(row) : undefined;
}

export function rememberPicks(all, engine, id, settings) {
  if (!id || !settings) return null;
  const next = sessionPicks(settings);
  if (JSON.stringify(savedPicks(all, engine, id)) === JSON.stringify(next)) return null;
  return { ...all, [id]: { engine, ...next } };
}

// Full Access chosen in a chat lasts for that live session. A cold open can still use a Full Access default.
const RESUMABLE_MODES = new Set(['default', 'acceptEdits', 'plan', 'auto', 'dontAsk']);
function sessionPicks(settings) {
  const picks = chatPicks(settings);
  if (RESUMABLE_MODES.has(settings?.permissionMode)) picks.permissionMode = settings.permissionMode;
  return picks;
}

export function chatStartMode(saved, { startMode, handoffMode } = {}) {
  return handoffMode ?? saved?.permissionMode ?? startMode;
}
