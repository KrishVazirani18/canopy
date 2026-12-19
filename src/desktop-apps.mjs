// Onboarding's Your Accounts: is the Claude, ChatGPT or Antigravity desktop app on this computer? Only whether it is
// there: its login is its own and is never read. A desktop app usually means a plan that Claude Code, Codex or agy
// is not signed in to yet, and Your Accounts then offers the tool's own sign-in.
//
//   desktopApps({ platform, home, env, exists, list })  -> { claude, chatgpt, antigravity }
//
// A Mac: the app bundle in /Applications or ~/Applications, as always. Windows: where each one's installer puts it.
//   - Claude: Anthropic's installer, for the user (%LOCALAPPDATA%\AnthropicClaude), or its Microsoft Store / MSIX
//     package, whose data folder is under %LOCALAPPDATA%\Packages (package folders are named <name>_<publisher id>).
//   - ChatGPT: the Microsoft Store package (OpenAI.ChatGPT-Desktop), or an installer's per-user folder.
//   - Antigravity: its installer, for the user (%LOCALAPPDATA%\Programs\Antigravity) or for everyone (Program Files).
// The installed program itself (under C:\Program Files\WindowsApps for a Store app) cannot be listed without
// administrator rights, so a Store app is known by its per-user package folder, which Windows makes at install.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

const STORE = {
  claude: /^(Claude|AnthropicPBC\.Claude|Anthropic\.Claude)_/i,
  chatgpt: /^OpenAI\.ChatGPT(-Desktop)?_/i,
  antigravity: /^Google\.Antigravity_/i,
};

export function desktopApps({ platform = process.platform, home, env = process.env, exists = existsSync, list = readdirSync } = {}) {
  const there = (p) => { try { return exists(p); } catch { return false; } };
  if (platform !== 'win32') {
    const has = (name) => [path.posix.join('/Applications', name), path.posix.join(home, 'Applications', name)].some(there);
    return { claude: has('Claude.app'), chatgpt: has('ChatGPT.app'), antigravity: has('Antigravity.app') };
  }
  const w = path.win32;
  const local = env.LOCALAPPDATA || w.join(home, 'AppData', 'Local');
  const programs = [env.ProgramFiles || env.PROGRAMFILES, env['ProgramFiles(x86)'] || env['PROGRAMFILES(X86)']].filter(Boolean);
  let packages = [];
  try { packages = list(w.join(local, 'Packages')).map(String); } catch { /* no Store apps for this user */ }
  const store = (key) => packages.some((name) => STORE[key].test(name));
  return {
    claude: store('claude') || [w.join(local, 'AnthropicClaude', 'claude.exe'), w.join(local, 'Programs', 'Claude', 'Claude.exe'), ...programs.map((p) => w.join(p, 'Claude', 'Claude.exe'))].some(there),
    chatgpt: store('chatgpt') || [w.join(local, 'Programs', 'ChatGPT', 'ChatGPT.exe'), ...programs.map((p) => w.join(p, 'ChatGPT', 'ChatGPT.exe'))].some(there),
    antigravity: store('antigravity') || [w.join(local, 'Programs', 'Antigravity', 'Antigravity.exe'), ...programs.map((p) => w.join(p, 'Antigravity', 'Antigravity.exe'))].some(there),
  };
}
