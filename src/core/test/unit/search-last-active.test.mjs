// Unit tests for chat-search.mjs (bounded LRU + byte-budgeted + idle-evicted cache, pre-stored lower,
// directory mtime caching, bounded parallel stat batching, generation supersede, setImmediate yielding)
// and last-active.mjs (bounded LRU maps, unified prompt/reply tail scan + in-flight deduplication, adaptive 32 KiB tail read).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { createChatSearch, IDLE_EVICT_MS, MAX_CACHE_BYTES, MAX_CACHE_FILES, searchChats } from '../../../chat-search.mjs';
import { createTailReaders, lastActive, lastPrompt, lastReply, MAX_CACHE_ENTRIES, previewOf, SMALL_TAIL_BYTES, TAIL_BYTES } from '../../../last-active.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-unit-search-tail-')));
after(() => fs.rmSync(root, { recursive: true, force: true }));

const slug = (dir) => path.resolve(dir).replace(/[^a-zA-Z0-9]/g, '-');
let tick = 0;
const stamp = (sec = ++tick) => new Date(Date.UTC(2026, 11, 12, 12, 0, sec)).toISOString();
const row = (obj) => JSON.stringify(obj) + '\n';
const userRow = (uuid, parentUuid, text, ts = stamp()) => ({
  type: 'user',
  uuid,
  parentUuid,
  timestamp: ts,
  origin: { kind: 'human' },
  message: { role: 'user', content: text },
});
const assistantRow = (uuid, parentUuid, text, ts = stamp()) => ({
  type: 'assistant',
  uuid,
  parentUuid,
  timestamp: ts,
  message: { role: 'assistant', content: [{ type: 'text', text }] },
});

function makeProject(name) {
  const configDir = path.join(root, `cfg-${name}`);
  const workDir = path.join(root, `work-${name}`);
  const folder = path.join(configDir, 'projects', slug(workDir));
  fs.mkdirSync(folder, { recursive: true });
  return {
    configDir,
    workDir,
    folder,
    file: (id) => path.join(folder, `${id}.jsonl`),
    save: (id, rows) => fs.writeFileSync(path.join(folder, `${id}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n'),
  };
}

// ---- chat-search.mjs ----

test('chat-search exports sane production bounds and pre-stores lowercased text without re-reading warm files', async () => {
  assert.equal(MAX_CACHE_FILES, 200);
  assert.equal(MAX_CACHE_BYTES, 24 * 1024 * 1024);
  assert.equal(IDLE_EVICT_MS, 3 * 60_000);

  const p = makeProject('warm');
  p.save('s1', [
    userRow('u1', null, 'Investigate WebSocket Reconnect Storms'),
    assistantRow('a1', 'u1', 'Added jittered backoff to the WebSocket client.'),
  ]);

  let reads = 0;
  let readdirs = 0;
  const searcher = createChatSearch({
    readFileFn: async (f, enc) => { reads++; return readFile(f, enc); },
    readdirFn: async (d) => { readdirs++; return readdir(d); },
  });

  const hits1 = await searcher.searchChats('websocket', [p.workDir], { configDir: p.configDir });
  assert.equal(hits1.length, 2);
  assert.equal(reads, 1);
  assert.equal(readdirs, 1);

  const cached = searcher.peek(p.file('s1'));
  assert.ok(cached);
  assert.equal(cached.messages.length, 2);
  assert.equal(cached.messages[0].lower, 'investigate websocket reconnect storms');
  assert.equal(cached.messages[1].lower, 'added jittered backoff to the websocket client.');

  // Subsequent keystrokes use both the directory mtime cache and the warm message cache.
  const hits2 = await searcher.searchChats('reconnect', [p.workDir], { configDir: p.configDir });
  assert.equal(hits2.length, 1);
  assert.equal(hits2[0].uuid, 'u1');
  assert.equal(reads, 1, 'warm file was not re-read');
  assert.equal(readdirs, 1, 'unchanged project folder was not re-listed');

  // Adding a new .jsonl updates directory mtimeNs and invalidates dirCache immediately.
  p.save('s2', [userRow('u2', null, 'Reconnect verified in staging')]);
  const hits3 = await searcher.searchChats('reconnect', [p.workDir], { configDir: p.configDir });
  assert.equal(hits3.length, 2);
  assert.equal(readdirs, 2, 'directory listing refreshed after new transcript appeared');
  assert.equal(reads, 2, 'only the newly added transcript was parsed');
  searcher.clear();
});

test('chat-search bounds cache by BOTH maxEntries (LRU order) and maxBytes budget, plus unref idle eviction', async () => {
  const p = makeProject('lru');
  for (const id of ['c1', 'c2', 'c3', 'c4']) {
    p.save(id, [userRow(`${id}-u`, null, `Unique token ${id} with payload ${'x'.repeat(300)}`)]);
  }

  const readCounts = new Map();
  let unrefCalled = false;
  const searcher = createChatSearch({
    maxEntries: 3,
    maxBytes: 1024 * 1024,
    idleMs: 35,
    readFileFn: async (f, enc) => {
      readCounts.set(f, (readCounts.get(f) ?? 0) + 1);
      return readFile(f, enc);
    },
    setTimer: (fn, ms) => {
      const t = setTimeout(fn, ms);
      const origUnref = t.unref.bind(t);
      t.unref = () => { unrefCalled = true; return origUnref(); };
      return t;
    },
  });

  // Load c1, c2, c3 by skipping the others first, then touch c1 so c2 becomes LRU.
  await searcher.searchChats('token', [p.workDir], { configDir: p.configDir, skip: new Set(['c4']) });
  assert.equal(searcher.stats().entries, 3);
  assert.equal(unrefCalled, true, 'idle eviction timer must be unref()d');

  // Touch c1 alone (using imported list for another dir? Easier: skip c2, c3, c4 so only c1 is touched and promoted).
  await searcher.searchChats('token', [p.workDir], { configDir: p.configDir, skip: new Set(['c2', 'c3', 'c4']) });
  // Now load c4 (skipping c2, c3): c2 was least-recently-used and must be evicted while c1 stays cached!
  await searcher.searchChats('token', [p.workDir], { configDir: p.configDir, skip: new Set(['c2', 'c3']) });
  assert.equal(searcher.stats().entries, 3);
  assert.ok(searcher.peek(p.file('c1')), 'recently touched c1 stayed in LRU cache');
  assert.equal(searcher.peek(p.file('c2')), null, 'oldest untouched c2 was evicted');
  assert.ok(searcher.peek(p.file('c4')), 'new c4 entered cache');

  // Wait past idleMs: cache & dirCache evict automatically to release RAM.
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(searcher.stats(), { entries: 0, bytes: 0, dirs: 0 });

  // Byte budget enforcement: tiny maxBytes (~1.8 KB) holds at most 2 of these ~800B entries even when maxEntries is 50.
  const byteBounded = createChatSearch({ maxEntries: 50, maxBytes: 1800, idleMs: 0 });
  const foundAll = await byteBounded.searchChats('token', [p.workDir], { configDir: p.configDir });
  assert.equal(foundAll.length, 4, 'all files are still searched even when cache byte budget is tight');
  assert.ok(byteBounded.stats().bytes <= 1800, `bytes=${byteBounded.stats().bytes} exceeded budget`);
  assert.ok(byteBounded.stats().entries >= 1 && byteBounded.stats().entries <= 2);
});

test('chat-search batches stat() in bounded parallel chunks, yields via setImmediate, and supersedes stale cold scans', async () => {
  const p = makeProject('concurrency');
  for (let i = 0; i < 20; i++) {
    p.save(`f${String(i).padStart(2, '0')}`, [
      userRow(`u-${i}`, null, `needleAlpha needleBravo item ${i}`),
    ]);
  }

  let activeStats = 0;
  let maxConcurrentStats = 0;
  let fileStatCalls = 0;
  let readCalls = 0;
  const searcher = createChatSearch({
    statBatch: 6,
    yieldEvery: 2,
    idleMs: 0,
    statFn: async (target, opts) => {
      if (target.endsWith('.jsonl')) {
        fileStatCalls++;
        activeStats++;
        maxConcurrentStats = Math.max(maxConcurrentStats, activeStats);
        await new Promise((r) => setTimeout(r, 3));
        activeStats--;
      }
      return stat(target, opts);
    },
    readFileFn: async (target, enc) => {
      readCalls++;
      await new Promise((r) => setTimeout(r, 4));
      return readFile(target, enc);
    },
  });

  // Verify setImmediate timer fires mid-scan instead of starving behind all 20 cold parses.
  let immediateTicks = 0;
  const ticker = setInterval(() => {}, 1000);
  ticker.unref();
  let scanning = true;
  const pump = () => {
    if (!scanning) return;
    immediateTicks++;
    setImmediate(pump);
  };
  setImmediate(pump);

  const hits = await searcher.searchChats('needleAlpha', [p.workDir], { configDir: p.configDir });
  scanning = false;
  clearInterval(ticker);

  assert.equal(hits.length, 20);
  assert.equal(fileStatCalls, 20, 'each cold file is stat()ed once, not twice');
  assert.ok(maxConcurrentStats > 1 && maxConcurrentStats <= 6, `expected parallel stat batching in (1, 6], saw ${maxConcurrentStats}`);
  assert.ok(immediateTicks >= 4, `expected event loop yields during cold scan, saw ${immediateTicks}`);

  // Supersede check: clear cache, kick off slow cold scan for needleAlpha, then immediately supersede with needleBravo.
  searcher.clear();
  readCalls = 0;
  const stalePromise = searcher.searchChats('needleAlpha', [p.workDir], { configDir: p.configDir });
  await new Promise((r) => setTimeout(r, 10));
  const freshPromise = searcher.searchChats('needleBravo', [p.workDir], { configDir: p.configDir });
  const [staleHits, freshHits] = await Promise.all([stalePromise, freshPromise]);
  assert.deepEqual(staleHits, [], 'superseded cold scan exits early with []');
  assert.equal(freshHits.length, 20, 'newer search returns full results');
  assert.ok(readCalls < 40, `stale scan stopped reading cold files instead of completing full duplicate scan (reads=${readCalls})`);

  // Top-level searchChats export still works end-to-end.
  const topHits = await searchChats('needleBravo', [p.workDir], { configDir: p.configDir, limit: 5 });
  assert.equal(topHits.length, 5);
});

// ---- last-active.mjs ----

test('last-active unifies prompt & reply into one deduplicated adaptive 32 KiB tail read', async () => {
  assert.equal(MAX_CACHE_ENTRIES, 1500);
  assert.equal(SMALL_TAIL_BYTES, 32 * 1024);
  assert.equal(TAIL_BYTES, 512 * 1024);

  const p = makeProject('tail-fast');
  // Build a ~180 KiB transcript whose earlier history is large, with the latest prompt & reply inside the final 32 KiB.
  const filler = Array.from({ length: 18 }, (_, i) => row({
    type: 'user',
    timestamp: stamp(),
    toolUseResult: {},
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t-${i}`, content: 'z'.repeat(10_000) }] },
  })).join('');
  const promptTs = stamp();
  const replyTs = stamp();
  fs.writeFileSync(
    p.file('fast'),
    filler
      + row(userRow('u-last', null, 'Ship the adaptive tail reader 🚀', promptTs))
      + row(assistantRow('a-last', 'u-last', '## Shipped\n\nReads **32 KiB** first instead of 512 KiB.', replyTs)),
  );
  const totalSize = fs.statSync(p.file('fast')).size;
  assert.ok(totalSize > 160 * 1024, `expected >160 KiB file, got ${totalSize}`);

  let opens = 0;
  let stats = 0;
  const readSizes = [];
  const readers = createTailReaders({
    statFn: async (f) => { stats++; return stat(f); },
    openFn: async (f, flags) => {
      opens++;
      const fh = await open(f, flags);
      const origRead = fh.read.bind(fh);
      fh.read = async (buf, offset, length, position) => {
        readSizes.push(length);
        return origRead(buf, offset, length, position);
      };
      return fh;
    },
  });

  // Concurrent lastPrompt + lastReply deduplicates into ONE stat, ONE open, and ONE 32 KiB read!
  const [promptAt, replyLine] = await Promise.all([
    readers.lastPrompt('fast', p.workDir, p.configDir),
    readers.lastReply('fast', p.workDir, p.configDir),
  ]);
  assert.equal(promptAt, Date.parse(promptTs));
  assert.equal(replyLine, 'Reads 32 KiB first instead of 512 KiB.');
  assert.equal(stats, 1, 'concurrent prompt + reply shared one stat');
  assert.equal(opens, 1, 'concurrent prompt + reply shared one open');
  assert.deepEqual(readSizes, [SMALL_TAIL_BYTES], 'only a single 32 KiB tail read was needed');

  // Subsequent warm calls do 0 opens and 0 reads.
  assert.equal(await readers.lastReply('fast', p.workDir, p.configDir), 'Reads 32 KiB first instead of 512 KiB.');
  assert.equal(await readers.lastPrompt('fast', p.workDir, p.configDir), Date.parse(promptTs));
  assert.equal(opens, 1);
  assert.equal(readSizes.length, 1);
});

test('last-active expands beyond 32 KiB up to 512 KiB+ when prompt is buried behind tool output, and handles split UTF-8 & partial lines', async () => {
  const p = makeProject('tail-deep');
  const earlyTs = stamp();
  const lateReplyTs = stamp();
  const bigToolOutput = Array.from({ length: 12 }, (_, i) => row({
    type: 'user',
    timestamp: stamp(),
    toolUseResult: {},
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `tool-${i}`, content: 'm'.repeat(12_000) }] },
  })).join('');

  // Place multi-byte UTF-8 characters right around chunk boundaries too.
  const utf8Reply = `All café — résumé checks passed ✨ (${'ω'.repeat(40)})`;
  fs.writeFileSync(
    p.file('deep'),
    row(userRow('u1', null, 'Run the full benchmark suite', earlyTs))
      + bigToolOutput
      + row(assistantRow('a1', 'u1', utf8Reply, lateReplyTs)),
  );

  const readLengths = [];
  const readers = createTailReaders({
    openFn: async (f, flags) => {
      const fh = await open(f, flags);
      const origRead = fh.read.bind(fh);
      fh.read = async (buf, offset, length, position) => {
        readLengths.push(length);
        return origRead(buf, offset, length, position);
      };
      return fh;
    },
  });

  const [promptAt, replyLine] = await Promise.all([
    readers.lastPrompt('deep', p.workDir, p.configDir),
    readers.lastReply('deep', p.workDir, p.configDir),
  ]);
  assert.equal(promptAt, Date.parse(earlyTs));
  assert.equal(replyLine, previewOf(utf8Reply));
  assert.equal(readLengths[0], SMALL_TAIL_BYTES, 'tried 32 KiB chunk first');
  assert.equal(readLengths.length, 2, 'expanded once to cover remainder of file within 512 KiB');

  // Partial line caught mid-write does not advance `scanned` past the incomplete line.
  const nextTs = stamp();
  const nextLine = row(userRow('u2', 'a1', 'Follow-up prompt after partial flush', nextTs));
  fs.appendFileSync(p.file('deep'), nextLine.slice(0, 24));
  assert.equal(await readers.lastPrompt('deep', p.workDir, p.configDir), Date.parse(earlyTs));
  fs.appendFileSync(p.file('deep'), nextLine.slice(24));
  assert.equal(await readers.lastPrompt('deep', p.workDir, p.configDir), Date.parse(nextTs));
  assert.equal(await readers.lastReply('deep', p.workDir, p.configDir), previewOf(utf8Reply));
});

test('last-active bounds both lastActive and unified summary caches as LRU Maps', async () => {
  const p = makeProject('tail-lru');
  for (let i = 1; i <= 5; i++) {
    const ts = stamp();
    fs.writeFileSync(
      p.file(`s${i}`),
      row(userRow(`u${i}`, null, `Prompt ${i}`, ts)) + row(assistantRow(`a${i}`, `u${i}`, `Reply ${i}`, ts)),
    );
  }

  const opened = [];
  const readers = createTailReaders({
    maxEntries: 3,
    openFn: async (f, flags) => {
      opened.push(path.basename(f, '.jsonl'));
      return open(f, flags);
    },
  });

  for (const id of ['s1', 's2', 's3']) {
    await readers.lastActive(id, p.workDir, p.configDir);
    await readers.lastPrompt(id, p.workDir, p.configDir);
  }
  assert.deepEqual(readers.stats(), { activeEntries: 3, summaryEntries: 3, activeInflight: 0, summaryInflight: 0 });

  // Touch s1 in both caches so s2 becomes the LRU victim when s4 is loaded.
  opened.length = 0;
  await readers.lastActive('s1', p.workDir, p.configDir);
  await readers.lastReply('s1', p.workDir, p.configDir);
  assert.deepEqual(opened, [], 's1 hit both caches');

  await readers.lastActive('s4', p.workDir, p.configDir);
  await readers.lastPrompt('s4', p.workDir, p.configDir);
  assert.equal(readers.stats().activeEntries, 3);
  assert.equal(readers.stats().summaryEntries, 3);

  // s1 is still cached (0 opens), whereas evicted s2 must re-open on access.
  opened.length = 0;
  await readers.lastActive('s1', p.workDir, p.configDir);
  await readers.lastReply('s1', p.workDir, p.configDir);
  assert.deepEqual(opened, [], 'promoted s1 was retained');

  await readers.lastActive('s2', p.workDir, p.configDir);
  await readers.lastPrompt('s2', p.workDir, p.configDir);
  assert.deepEqual(opened, ['s2', 's2'], 'evicted s2 re-opened for active and summary');

  // Verify top-level exports also work cleanly.
  assert.equal(await lastReply('s1', p.workDir, p.configDir), 'Reply 1');
  assert.ok(Number.isFinite(await lastPrompt('s1', p.workDir, p.configDir)));
  assert.ok(Number.isFinite(await lastActive('s1', p.workDir, p.configDir)));
});
