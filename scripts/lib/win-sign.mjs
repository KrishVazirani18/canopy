// Authenticode signing for the Windows app and its installer (scripts/build-app.mjs, scripts/make-installer.mjs).
//
// Windows shows a "Windows protected your PC" (SmartScreen) warning for a program nobody has signed, and an unknown
// publisher for one signed by a certificate it has not seen many times. Signing is switched on by the environment
// alone, as on the Mac; with nothing set the app and installer are left unsigned and everything else is the same.
// Three ways, the first one set wins (docs/RELEASING.md, "Signing on Windows", has what each costs):
//
//   Azure Trusted Signing (Microsoft's signing service; the certificate lives with Microsoft, renewed by itself)
//     CANOPY_WIN_SIGN_DLIB       Azure.CodeSigning.Dlib.dll, from the Microsoft.Trusted.Signing.Client package
//     CANOPY_WIN_SIGN_METADATA   a metadata.json naming the account: { "Endpoint", "CodeSigningAccountName",
//                                "CertificateProfileName" }. The service is signed in to with AZURE_CLIENT_ID,
//                                AZURE_CLIENT_SECRET and AZURE_TENANT_ID, which the dlib reads itself.
//   a certificate in the Windows certificate store (an EV certificate on a token, a cloud HSM's own driver)
//     CANOPY_WIN_CERT_SHA1       the certificate's thumbprint
//   a .pfx file
//     CANOPY_WIN_CERT_FILE       the .pfx;  CANOPY_WIN_CERT_PASSWORD  its password
//
//   CANOPY_WIN_TIMESTAMP_URL     a timestamp server other than the default for that way
//   CANOPY_SIGNTOOL              signtool.exe, when it is not in the newest Windows SDK
//
// Every signature is timestamped, so it stays good after the certificate expires.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { winPsEnv } from '../../src/core/app-update.mjs';

const AZURE_TIMESTAMP = 'http://timestamp.acs.microsoft.com';
const TIMESTAMP = 'http://timestamp.digicert.com';

/**
 * What signtool is asked to do, from the environment: { kind, args } where args come after `signtool` and before the
 * files. Null when nothing is set: the build is unsigned.
 * @returns {{kind: 'azure'|'store'|'pfx', args: string[]}|null}
 */
export function windowsSigning(env = process.env) {
  const stamp = (fallback) => ['/tr', env.CANOPY_WIN_TIMESTAMP_URL || fallback, '/td', 'SHA256'];
  if (env.CANOPY_WIN_SIGN_DLIB && env.CANOPY_WIN_SIGN_METADATA) {
    return { kind: 'azure', args: ['sign', '/fd', 'SHA256', ...stamp(AZURE_TIMESTAMP), '/dlib', env.CANOPY_WIN_SIGN_DLIB, '/dmdf', env.CANOPY_WIN_SIGN_METADATA] };
  }
  if (env.CANOPY_WIN_CERT_SHA1) return { kind: 'store', args: ['sign', '/fd', 'SHA256', ...stamp(TIMESTAMP), '/sha1', env.CANOPY_WIN_CERT_SHA1] };
  if (env.CANOPY_WIN_CERT_FILE) {
    return { kind: 'pfx', args: ['sign', '/fd', 'SHA256', ...stamp(TIMESTAMP), '/f', env.CANOPY_WIN_CERT_FILE, ...(env.CANOPY_WIN_CERT_PASSWORD ? ['/p', env.CANOPY_WIN_CERT_PASSWORD] : [])] };
  }
  return null;
}

/** signtool.exe: the one named, else the newest in the Windows SDK for this kind of PC. */
export function findSigntool(env = process.env, arch = process.arch) {
  if (env.CANOPY_SIGNTOOL) return env.CANOPY_SIGNTOOL;
  const kits = path.win32.join(env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Windows Kits', '10', 'bin');
  let versions = [];
  try { versions = fs.readdirSync(kits).filter((v) => /^10\.\d+\.\d+\.\d+$/.test(v)); } catch { /* no SDK */ }
  versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  for (const v of versions) {
    for (const a of [arch === 'arm64' ? 'arm64' : 'x64', 'x86']) {
      const tool = path.win32.join(kits, v, a, 'signtool.exe');
      if (fs.existsSync(tool)) return tool;
    }
  }
  throw new Error('signtool.exe was not found. Install the Windows SDK, or name it with CANOPY_SIGNTOOL.');
}

/** The files in a folder Windows checks signatures on: programs, libraries and Node's native modules. */
export function signableFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(exe|dll|node)$/i.test(e.name)) out.push(p);
    }
  };
  walk(dir);
  return out.sort();
}

/** Which of these files carry no good signature yet (Microsoft's own, such as the terminal's console host, keep theirs). */
function unsigned(files) {
  const list = path.join(path.dirname(files[0]), `.canopy-sign-${process.pid}.txt`);
  fs.writeFileSync(list, files.join('\n'));
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Get-Content -LiteralPath $env:CANOPY_SIGN_LIST | ForEach-Object { $s = Get-AuthenticodeSignature -LiteralPath $_; if ($s.Status -ne "Valid") { $_ } }'],
    { env: winPsEnv(process.env, { CANOPY_SIGN_LIST: list }), maxBuffer: 16 * 1024 * 1024 }).toString();
    return out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  } finally { fs.rmSync(list, { force: true }); }
}

/**
 * Signs files with what the environment names. Throws when signing was asked for and failed: a release is never
 * half signed. Answers the kind of signing, or null when nothing is set (the files are left as they are).
 * @param {string[]} files
 * @param {{env?: object, log?: (m: string) => void, onlyUnsigned?: boolean}} [o]
 */
export function signFiles(files, { env = process.env, log = console.log, onlyUnsigned = false } = {}) {
  const how = windowsSigning(env);
  if (!how || !files.length) return how?.kind ?? null;
  const todo = onlyUnsigned ? unsigned(files) : files;
  const tool = findSigntool(env);
  // A few at a time: one signtool call per file is slow, and the command line has a length limit.
  for (let i = 0; i < todo.length; i += 20) {
    execFileSync(tool, [...how.args, ...todo.slice(i, i + 20)], { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024 });
  }
  for (const f of todo) execFileSync(tool, ['verify', '/pa', '/q', f], { stdio: 'ignore' });
  log(`Signed ${todo.length} file${todo.length === 1 ? '' : 's'} (${how.kind})`);
  return how.kind;
}

/**
 * The same signing as one command line for Inno Setup (its SignTool directive), so the installer and the uninstaller
 * it writes are signed too. Inno puts the file where $f is and a quote where $q is. Null when unsigned.
 */
export function innoSignCommand(env = process.env) {
  const how = windowsSigning(env);
  if (!how) return null;
  // A dollar sign of its own (in a password, say) is written twice, or Inno would read it as one of its own.
  const q = (s) => { const t = s.replace(/"/g, '').replace(/\$/g, '$$$$'); return /\s/.test(t) ? `$q${t}$q` : t; };
  return [q(findSigntool(env)), ...how.args.map(q), '$f'].join(' ');
}
