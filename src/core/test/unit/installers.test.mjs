// Installing Claude Code, Codex and Antigravity (src/installers.mjs): which official route is taken, and what a failure says.
// Nothing is installed: the command runner, the PATH check and the does-it-run check are stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WINDOWS_MANUAL, install, installRoutes, runShell } from '../../../installers.mjs';
import { onlyOn } from '../helpers.mjs';

// The Mac's routes are tested as the Mac's on any computer; Windows' have tests of their own below.
const MAC = 'darwin';

const has = (...bins) => async (b) => bins.includes(b);
const yes = async () => true, no = async () => false;

test('each tool tries its maker’s installer first, then Homebrew and npm when they are there', async () => {
  const via = async (engine, ...bins) => (await installRoutes(engine, {}, has(...bins), MAC)).map((r) => r.via);
  assert.deepEqual(await via('codex'), ['OpenAI’s installer']);
  assert.deepEqual(await via('codex', 'brew', 'npm'), ['OpenAI’s installer', 'Homebrew', 'npm']);
  assert.deepEqual(await via('claude', 'npm'), ['Anthropic’s installer', 'npm']);
  const [codex] = await installRoutes('codex', {}, has(), MAC);
  assert.match(codex.cmd, /github\.com\/openai\/codex\/releases\/latest\/download\/install\.sh/);
  assert.match(codex.cmd, /CODEX_NON_INTERACTIVE=1/);
  assert.match((await installRoutes('claude', {}, has(), MAC))[0].cmd, /claude\.ai\/install\.sh/);
});

test('Antigravity has one route, Google’s own installer, downloaded to a file first and tried twice', async () => {
  const routes = await installRoutes('antigravity', {}, has('brew', 'npm'), MAC);
  assert.deepEqual(routes.map((r) => [r.via, r.tries]), [['Google’s installer', 2]], 'no Homebrew or npm route: Google offers none');
  const { cmd } = routes[0];
  assert.match(cmd, /curl -fsSL [^|]*"https:\/\/antigravity\.google\/cli\/install\.sh" -o "\$f" && \/bin\/bash "\$f"/);
  assert.doesNotMatch(cmd, /\|\s*(ba)?sh/, 'never piped into a shell');
  const ran = [];
  const ok = await install('antigravity', { env: {}, platform: MAC, exists: has(), runs: yes, run: async (c) => { ran.push(c); return { code: 0, tail: '' }; } });
  assert.deepEqual([ok, ran], [{ ok: true, via: 'Google’s installer' }, [cmd]]);
  const failed = await install('antigravity', { env: {}, platform: MAC, exists: has(), runs: no, run: async () => ({ code: 0, tail: '' }) });
  assert.deepEqual(failed, { error: 'Couldn’t install it. Check your connection and try again.', manual: 'curl -fsSL https://antigravity.google/cli/install.sh | bash' });
});

test('with no Homebrew and no Node, Codex still installs: OpenAI’s installer needs only curl', async () => {
  const ran = [];
  const r = await install('codex', { env: {}, platform: MAC, exists: has(), runs: yes, run: async (cmd) => { ran.push(cmd); return { code: 0, tail: '' }; } });
  assert.deepEqual(r, { ok: true, via: 'OpenAI’s installer' });
  assert.equal(ran.length, 1);
});

test('a failed download is tried again, then the next route; the first that leaves a tool that runs wins', async () => {
  const ran = [];
  const results = [{ code: 22, tail: 'curl: (22) 503' }, { code: 22, tail: 'curl: (22) 503' }, { code: 0, tail: '' }];
  const r = await install('codex', { env: {}, platform: MAC, exists: has('brew'), runs: yes, run: async (cmd) => { ran.push(cmd); return results.shift(); } });
  assert.deepEqual(r, { ok: true, via: 'Homebrew' });
  assert.equal(ran.length, 3);
  assert.equal(ran[2], 'brew install --cask codex');
});

test('an installer that says it worked but left nothing that runs does not count', async () => {
  const r = await install('claude', { env: {}, platform: MAC, exists: has(), runs: no, run: async () => ({ code: 0, tail: '' }) });
  assert.match(r.error, /connection/);
  assert.match(r.manual, /claude\.ai\/install\.sh/);
});

test('when every route fails it says so in words, and a timeout says it took too long', async () => {
  assert.match((await install('claude', { env: {}, platform: MAC, exists: has(), runs: yes, run: async () => ({ code: 1, tail: 'curl: (6)' }) })).error, /connection/);
  assert.match((await install('codex', { env: {}, platform: MAC, exists: has(), runs: no, run: async () => ({ code: -1, tail: '', timedOut: true }) })).error, /too long/, 'out of time, and no tool that runs');
});

// Run for real: these need the Mac's bash and curl, and the Windows ones below need PowerShell.
test('a broken download never runs: the script is saved to a file and run only if curl succeeded', { skip: onlyOn('darwin') }, async () => {
  const [route] = await installRoutes('claude', {}, has(), MAC);
  const fake = route.cmd.replace('curl -fsSL --retry 3 --retry-delay 2 --connect-timeout 20', 'false').replace('/bin/bash "$f"', 'echo RAN');
  const r = await runShell(fake, { PATH: process.env.PATH });
  assert.notEqual(r.code, 0);
  assert.doesNotMatch(r.tail, /RAN/);
});

test('runShell runs a real command and keeps the end of its output', { skip: onlyOn('darwin') }, async () => {
  const r = await runShell('echo hello; echo oops 1>&2; exit 3', { PATH: process.env.PATH });
  assert.equal(r.code, 3);
  assert.match(r.tail, /hello/);
  assert.match(r.tail, /oops/);
});

// ---- Windows ----

test('on Windows each maker’s PowerShell installer comes first; Claude Code then has WinGet and npm, Codex npm', async () => {
  const via = async (engine, ...bins) => (await installRoutes(engine, {}, has(...bins), 'win32')).map((r) => r.via);
  assert.deepEqual(await via('claude'), ['Anthropic’s installer']);
  assert.deepEqual(await via('claude', 'winget', 'npm', 'brew'), ['Anthropic’s installer', 'WinGet', 'npm']);
  assert.deepEqual(await via('codex', 'winget', 'npm'), ['OpenAI’s installer', 'npm'], 'OpenAI does not document WinGet for the CLI');
  assert.deepEqual(await via('antigravity', 'winget', 'npm'), ['Google’s installer']);
  const url = async (engine) => (await installRoutes(engine, {}, has(), 'win32'))[0].cmd;
  assert.match(await url('claude'), /Invoke-WebRequest -UseBasicParsing -Uri 'https:\/\/claude\.ai\/install\.ps1' -OutFile \$f/);
  assert.match(await url('codex'), /'https:\/\/github\.com\/openai\/codex\/releases\/latest\/download\/install\.ps1'/);
  assert.match(await url('codex'), /\$env:CODEX_NON_INTERACTIVE = '1'/);
  assert.match(await url('antigravity'), /'https:\/\/antigravity\.google\/cli\/install\.ps1'/);
  for (const e of ['claude', 'codex', 'antigravity']) {
    const cmd = await url(e);
    assert.doesNotMatch(cmd, /\|\s*iex/i, 'never piped into PowerShell: downloaded to a file, run only once it is all there');
    assert.match(cmd, /finally \{ Remove-Item/, 'the downloaded script is deleted');
    assert.match(cmd.split('\n')[0], /SecurityProtocolType\]::Tls12/, 'TLS 1.2 is on before the download: Windows PowerShell 5.1 may offer only TLS 1.0');
  }
});

test('on Windows a failed install says what to paste into PowerShell, and a missing Git for Windows is only said', async () => {
  const logs = [];
  const failed = await install('codex', { env: {}, platform: 'win32', exists: has(), runs: yes, run: async () => ({ code: 1, tail: 'Invoke-WebRequest: 503' }) });
  assert.deepEqual(failed, { error: 'Couldn’t install it. Check your connection and try again.', manual: WINDOWS_MANUAL.codex });
  const ok = await install('claude', { env: {}, platform: 'win32', exists: has(), runs: yes, git: () => null, log: (m) => logs.push(m), run: async () => ({ code: 0, tail: '' }) });
  assert.deepEqual(ok, { ok: true, via: 'Anthropic’s installer' });
  assert.ok(logs.some((l) => /Git for Windows is not installed/.test(l)));
  logs.length = 0;
  await install('claude', { env: {}, platform: 'win32', exists: has(), runs: yes, git: () => 'C:\\Program Files\\Git\\bin\\bash.exe', log: (m) => logs.push(m), run: async () => ({ code: 0, tail: '' }) });
  assert.ok(!logs.some((l) => /Git for Windows/.test(l)));
});

test('on Windows runShell runs PowerShell, the command exactly as written, and keeps the end of its output', { skip: onlyOn('win32') }, async () => {
  const r = await runShell(`Write-Output "hello 'there'"; [Console]::Error.WriteLine('oops'); exit 3`, { ...process.env }, { platform: 'win32' });
  assert.equal(r.code, 3);
  assert.match(r.tail, /hello 'there'/);
  assert.match(r.tail, /oops/);
  // A download that fails never runs: the installer's script is only run once it is on disk.
  const [route] = await installRoutes('claude', {}, has(), 'win32');
  const broken = await runShell(route.cmd.replace('https://claude.ai/install.ps1', 'https://127.0.0.1:9/nothing.ps1'), { ...process.env }, { platform: 'win32' });
  assert.notEqual(broken.code, 0);
});

test('on Windows a maker’s installer is downloaded, run with its exit code kept, and deleted', { skip: onlyOn('win32'), timeout: 60_000 }, async () => {
  const http = await import('node:http');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const body = { '/ok.ps1': 'Write-Output "installed $env:CODEX_NON_INTERACTIVE"; exit 0', '/fail.ps1': 'Write-Output "gave up"; exit 4' };
  const server = http.createServer((req, res) => { const b = body[req.url]; res.writeHead(b ? 200 : 404); res.end(b ?? ''); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-ps-'));
  const env = { ...process.env, TMP: tmp, TEMP: tmp };
  try {
    const [codex] = await installRoutes('codex', {}, has(), 'win32');
    const swap = (file) => codex.cmd.replace('https://github.com/openai/codex/releases/latest/download/install.ps1', `${base}${file}`);
    const ok = await runShell(swap('/ok.ps1'), env, { platform: 'win32' });
    assert.equal(ok.code, 0, ok.tail);
    assert.match(ok.tail, /installed 1/, 'the installer ran, with its variables set');
    const failed = await runShell(swap('/fail.ps1'), env, { platform: 'win32' });
    assert.equal(failed.code, 4, failed.tail);
    assert.match(failed.tail, /gave up/);
    const missing = await runShell(swap('/none.ps1'), env, { platform: 'win32' });
    assert.notEqual(missing.code, 0);
    assert.deepEqual(fs.readdirSync(tmp).filter((f) => f.startsWith('canopy-install-')), [], 'each downloaded script is deleted');
  } finally {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ---- Out of time ----

test('an installer out of time is stopped with everything it started, and the call answers promptly', { skip: onlyOn('darwin') }, async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-install-'));
  const marker = path.join(dir, 'child-finished');
  try {
    const t0 = Date.now();
    // A descendant that holds the output open and would finish its work after the deadline.
    const r = await runShell(`/bin/bash -c 'sleep 1; echo finished > "${marker}"'; echo shell-finished`, { PATH: '/bin:/usr/bin' }, { limitMs: 100, graceMs: 200, drainMs: 200 });
    const took = Date.now() - t0;
    assert.equal(r.timedOut, true);
    assert.ok(took < 900, `answered in ${took} ms, before the child would have finished`);
    await new Promise((resolve) => setTimeout(resolve, 1300));
    assert.equal(fs.existsSync(marker), false, 'the child was stopped, not left working');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a child that ignores the polite stop is made to stop', { skip: onlyOn('darwin') }, async () => {
  const t0 = Date.now();
  const r = await runShell(`trap '' TERM; /bin/bash -c "trap '' TERM; sleep 5"`, { PATH: '/bin:/usr/bin' }, { limitMs: 100, graceMs: 150, drainMs: 150 });
  assert.equal(r.timedOut, true);
  assert.ok(Date.now() - t0 < 1500);
});

test('a clean install answers with its exit code and output, untouched by the deadline', { skip: onlyOn('darwin') }, async () => {
  const r = await runShell('echo installed; exit 0', { PATH: '/bin:/usr/bin' }, { limitMs: 5000 });
  assert.deepEqual([r.code, r.timedOut, r.tail.trim()], [0, false, 'installed']);
});

test('an install that timed out but left a tool that runs counts, and is not tried again', async () => {
  const ran = [];
  const r = await install('claude', { env: {}, platform: MAC, exists: has(), runs: yes, run: async (c) => { ran.push(c); return { code: -1, tail: '', timedOut: true }; } });
  assert.deepEqual(r, { ok: true, via: 'Anthropic’s installer' });
  assert.equal(ran.length, 1);
});

test('on Windows an installer out of time is stopped with the processes it started, and the call answers promptly', { skip: onlyOn('win32'), timeout: 60_000 }, async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'canopy-install-'));
  const marker = path.join(dir, 'child-finished');
  try {
    const t0 = Date.now();
    // A second PowerShell, started by the first, that holds the output open and would write after the deadline.
    const inner = `Start-Sleep -Seconds 6; Set-Content -LiteralPath '${marker.replace(/'/g, "''")}' -Value finished`;
    const r = await runShell(`powershell.exe -NoProfile -NonInteractive -Command "${inner.replace(/"/g, '\\"')}"; Write-Output shell-finished`, { ...process.env }, { limitMs: 2500, graceMs: 500, drainMs: 500, platform: 'win32' });
    const took = Date.now() - t0;
    assert.equal(r.timedOut, true);
    assert.ok(took < 6000, `answered in ${took} ms, before the child would have finished`);
    await new Promise((resolve) => setTimeout(resolve, 7000));
    assert.equal(fs.existsSync(marker), false, 'the child was stopped, not left working');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
