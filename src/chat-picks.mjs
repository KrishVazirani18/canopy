// Only carry model controls across sessions. Permissions, accounts and tool settings have separate lifetimes.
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
  return row?.engine === engine ? chatPicks(row) : undefined;
}

export function rememberPicks(all, engine, id, settings) {
  if (!id || !settings) return null;
  const next = chatPicks(settings);
  if (JSON.stringify(savedPicks(all, engine, id)) === JSON.stringify(next)) return null;
  return { ...all, [id]: { engine, ...next } };
}
