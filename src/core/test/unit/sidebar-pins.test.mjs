import assert from 'node:assert/strict';
import { test } from 'node:test';
import { includePinnedClaude, resolveSidebarPins } from '../../../sidebar-pins.mjs';
import { Handoffs } from '../../../handoffs.mjs';
import { CodexChats } from '../../../codex-chats.mjs';
import { CodexListed } from '../../../codex-listed.mjs';
import { AgyChats } from '../../../agy-chats.mjs';
import { AgyListed } from '../../../agy-listed.mjs';

const cwd = '/tmp/removed-project';
const id = n => `11111111-2222-4333-8444-${String(n).padStart(12, '0')}`;

test('a pinned chat follows its latest provider session, including after switching back', async () => {
  const [claude, codex, agy, neighbour] = [1, 2, 3, 4].map(id);
  const record = (from, to, fromEngine, toEngine, at) => ({
    from: { id: from, engine: fromEngine }, to: { id: to, engine: toEngine }, cwd, at,
  });
  let links = {
    [codex]: record(claude, codex, 'claude', 'codex', 1),
    [agy]: record(codex, agy, 'codex', 'antigravity', 2),
  };
  const handoffs = new Handoffs({
    load: () => links, save: value => { links = value; }, now: () => 4,
    historyOf: async key => key === agy ? [{ kind: 'user-text', text: 'Carry on', at: 3 }] : [],
  });
  const before = resolveSidebarPins([neighbour, claude, codex], handoffs.headsByPreviousId());
  assert.deepEqual([...before.pinned], [neighbour, agy]);
  assert.deepEqual(new Set(before.previousIds.get(agy)), new Set([claude, codex]));
  assert.deepEqual(before.retained, new Set([neighbour, claude, codex, agy]));

  assert.equal((await handoffs.back({ from: agy, to: claude }, { cwd })).ok, true);
  const after = resolveSidebarPins([neighbour, agy], handoffs.headsByPreviousId());
  assert.deepEqual([...after.pinned], [neighbour, claude]);
  assert.deepEqual(handoffs.hidden(), new Set([codex, agy]));
  const row = { sessionId: claude, cwd };
  assert.deepEqual(await includePinnedClaude([], after.pinned, {
    hidden: handoffs.hidden(), known: () => false, getSessionInfo: async key => key === claude ? row : null,
  }), [row]);
});

test('Claude pins outside the visible folders resolve by ID without duplicates, hidden chats or other engines', async () => {
  const visible = { sessionId: id(1), cwd: '/tmp/visible' };
  const pin = { sessionId: id(2), cwd, summary: 'A pinned chat' };
  const reads = [];
  const rows = await includePinnedClaude([visible], new Set([id(1), id(2), id(3), id(4), id(5), 'fork-draft-1']), {
    hidden: new Set([id(3)]), known: key => key === id(4),
    getSessionInfo: async key => {
      reads.push(key);
      if (key === id(5)) throw new Error('missing');
      return pin;
    },
  });
  assert.deepEqual(rows, [visible, pin]);
  assert.deepEqual(reads, [id(2), id(5)]);
});

for (const [engine, Chats, Listed] of [['codex', CodexChats, CodexListed], ['antigravity', AgyChats, AgyListed]]) {
  test(`${engine} pins keep their folder after removal, provider refresh and reload`, async () => {
    const pinned = new Set([id(1), id(3), id(5)]);
    const own = {
      [id(1)]: { cwd, title: 'Pinned' }, [id(2)]: { cwd, title: 'Neighbour' }, [id(5)]: { cwd, gone: true },
    };
    const external = [3, 4].map(n => ({ id: id(n), title: 'External ' + n, cwd, source: 'cli', updatedAt: 123 }));
    let projects = [cwd], saved;
    const provider = () => new Listed({
      folders: () => projects, isPinned: key => pinned.has(key), load: () => saved, save: entries => { saved = entries; },
      service: { listThreads: async () => ({ ok: true, threads: external }) }, realpath: async p => p,
    });
    const listed = provider();
    await listed.refresh({ sessions: external });
    assert.ok(listed.has(id(4)));
    projects = [];
    await listed.refresh({ sessions: external });
    assert.ok(listed.has(id(3)));
    assert.ok(!listed.has(id(4)));
    const restored = provider();
    const chats = new Chats({ load: () => own, listed: restored, installed: () => false });
    if (engine === 'codex') chats.listFrom(restored);
    assert.deepEqual(chats.rows([]), []);
    assert.deepEqual(chats.rows([], { pinned }).map(r => [r.id, r.cwd, r.engine]), [[id(1), cwd, engine], [id(3), cwd, engine]]);
    assert.equal(chats.rows([cwd], { pinned }).length, 3, 'adding back the folder lists each chat once');
    pinned.clear();
    await restored.refresh({ sessions: external });
    assert.deepEqual(chats.rows([], { pinned }), []);
    assert.ok(!restored.has(id(3)));
  });
}
