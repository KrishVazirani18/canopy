// Which code blocks in a reply have a Run button, and what the window tells main about the one that was clicked.
//
// On a Mac a reply's bash, sh, shell and zsh blocks have Run (and a block with no language that reads as commands,
// lib/run-report.ts plainCommand), and they run in your own shell: nothing else is offered, and main is told nothing
// about the language, exactly as before Windows. On Windows Claude writes for the shells that are there, so a
// PowerShell block (powershell, pwsh, ps1, ps) and a Command Prompt block (cmd, bat, batch) have Run as well, and main
// is told the block's language so it picks the shell to match (src/run-ipc.mjs runShell: bash in Git Bash, or in
// PowerShell without Git; PowerShell in PowerShell; cmd in cmd.exe). The sets are main's own, so a block offered Run
// here is one main knows how to run.
//
// Plain TypeScript with the platform as a parameter, so node checks both ways on any computer
// (src/core/test/unit/run-langs.test.mjs).
import { platform, type Platform } from './platform.ts';

const SHELL = new Set(['bash', 'sh', 'shell', 'zsh']);
const POWERSHELL = new Set(['powershell', 'pwsh', 'ps1', 'ps']);
const CMD = new Set(['cmd', 'bat', 'batch']);

/** How a block is run, and so how it is drawn and reported: a POSIX shell, PowerShell, or Command Prompt. */
export type RunFamily = 'sh' | 'powershell' | 'cmd';

/** The block's family on Windows (any case: a fence is often written ```PowerShell), or null for any other language. */
function windowsFamily(language: string): RunFamily | null {
  const l = language.toLowerCase();
  return SHELL.has(l) ? 'sh' : POWERSHELL.has(l) ? 'powershell' : CMD.has(l) ? 'cmd' : null;
}

/** May a block in this language have Run? A block with no language may (whether it does is plainCommand's call). On
 *  a Mac only the shell languages, as written (case and all), as it always was. */
export function runsLanguage(language: string, p: Platform = platform()): boolean {
  if (!language) return true;
  return p === 'win32' ? windowsFamily(language) !== null : SHELL.has(language);
}

/** How the block runs. Always a shell's off Windows; a block with no language runs as bash there too (main's rule). */
export function runFamily(language: string, p: Platform = platform()): RunFamily {
  return p === 'win32' ? windowsFamily(language) ?? 'sh' : 'sh';
}

/** What `run:start` is told about the language: nothing on a Mac (main runs your shell, whatever the block said), the
 *  block's language on Windows, lower-cased as main reads it. */
export function runLangFor(language: string, p: Platform = platform()): string | undefined {
  return p === 'win32' ? language.toLowerCase() : undefined;
}

/** How the command is drawn as typed at a prompt: the prompt, the end of a line that goes on to the next, and a
 *  comment line. A shell's "$", "\" and "#"; PowerShell's ">" with a backtick to go on and "#" for a comment; Command
 *  Prompt's ">" with "^" to go on and REM or "::" for a comment. */
export function promptOf(family: RunFamily): { prompt: string; continues: RegExp; comment: RegExp } {
  if (family === 'powershell') return { prompt: '>', continues: /`\s*$/, comment: /^\s*#/ };
  if (family === 'cmd') return { prompt: '>', continues: /\^\s*$/, comment: /^\s*(?:rem\b|::)/i };
  return { prompt: '$', continues: /\\\s*$/, comment: /^\s*#/ };
}
