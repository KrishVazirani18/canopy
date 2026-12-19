// Windows PowerShell, for the few things Windows only tells through it: which windows are on screen and whose
// (look-capture.mjs), and which processes have a file open (codex-held.mjs). Nothing here runs on a Mac.
//
//   powershellExe(env)            the full path of Windows PowerShell 5.1, which every Windows 10 and 11 has. Always
//                                 the one in the system folder, never one found on PATH: a folder on PATH that
//                                 someone else can write to must not get to choose what runs.
//   encodeCommand(script)         the script as -EncodedCommand takes it (UTF-16LE, base64): no quoting to get wrong
//   powershellArgs(script)        the arguments that run it: no profile, no prompts, its output as UTF-8
//   runPowerShell(script, opts)   run a script to its end: what it printed, or null when it could not be run, failed
//                                 or took too long. No profile, no window, nothing asked of the user.
//   winPsEnv(env, extra)          the environment Windows PowerShell is given (runPowerShell, the updater's helper)
import { execFile } from 'node:child_process';
import path from 'node:path';

export function powershellExe(env = process.env) {
  const root = env.SystemRoot || env.SYSTEMROOT || env.windir || env.WINDIR || 'C:\\Windows';
  return path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

/**
 * The environment Windows PowerShell is given: this one without PSModulePath. Canopy opened from PowerShell 7 inherits
 * PowerShell 7's module folders, and Windows PowerShell then loads 7's modules, which it cannot (Get-AuthenticodeSignature
 * failed so on GitHub's Windows machines, and Get-ItemProperty can come back empty). Without it Windows PowerShell finds
 * its own.
 */
export function winPsEnv(env = process.env, extra = {}) {
  const out = { ...env, ...extra };
  for (const k of Object.keys(out)) if (k.toLowerCase() === 'psmodulepath') delete out[k];
  return out;
}

export const encodeCommand = (script) => Buffer.from(String(script), 'utf16le').toString('base64');

// Output as UTF-8 whatever the console's code page, and errors kept out of what is printed.
const PRELUDE = "$ErrorActionPreference = 'SilentlyContinue'; $ProgressPreference = 'SilentlyContinue'; [Console]::OutputEncoding = [Text.Encoding]::UTF8;\n";

/** The arguments that run `script` in Windows PowerShell: no profile, no prompts, output as UTF-8. */
export const powershellArgs = (script) => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodeCommand(PRELUDE + script)];

/**
 * Runs in `env` (this process's by default) without PowerShell 7's module folders (winPsEnv).
 * @param {string} script
 * @param {{ timeout?: number, exec?: typeof execFile, env?: Record<string, string | undefined> }} [opts]
 * @returns {Promise<string | null>}
 */
export function runPowerShell(script, { timeout = 8000, exec = execFile, env = process.env } = {}) {
  return new Promise((resolve) => {
    try {
      exec(powershellExe(env), powershellArgs(script),
        { timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8', env: winPsEnv(env) },
        (err, stdout) => resolve(err ? null : String(stdout ?? '')));
    } catch { resolve(null); }
  });
}
