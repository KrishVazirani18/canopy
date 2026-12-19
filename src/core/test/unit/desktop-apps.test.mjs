// Which desktop apps onboarding sees (src/desktop-apps.mjs), on a made-up disk: nothing real is looked at.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { desktopApps } from '../../../desktop-apps.mjs';

const disk = (files, folders = {}) => ({ exists: (p) => files.includes(p), list: (p) => { if (!folders[p]) throw new Error('ENOENT'); return folders[p]; } });

test('a Mac: the app bundles in /Applications or ~/Applications, as always', () => {
  const got = desktopApps({ platform: 'darwin', home: '/Users/me', ...disk(['/Applications/Claude.app', '/Users/me/Applications/Antigravity.app']) });
  assert.deepEqual(got, { claude: true, chatgpt: false, antigravity: true });
});

test('Windows: each app where its installer puts it, for the user or for everyone', () => {
  const env = { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local', ProgramFiles: 'C:\\Program Files' };
  const none = desktopApps({ platform: 'win32', home: 'C:\\Users\\me', env, ...disk([]) });
  assert.deepEqual(none, { claude: false, chatgpt: false, antigravity: false }, 'no Packages folder is nothing installed, not an error');
  const installers = desktopApps({ platform: 'win32', home: 'C:\\Users\\me', env, ...disk(['C:\\Users\\me\\AppData\\Local\\AnthropicClaude\\claude.exe', 'C:\\Program Files\\Antigravity\\Antigravity.exe']) });
  assert.deepEqual(installers, { claude: true, chatgpt: false, antigravity: true });
  const userAntigravity = desktopApps({ platform: 'win32', home: 'C:\\Users\\me', env, ...disk(['C:\\Users\\me\\AppData\\Local\\Programs\\Antigravity\\Antigravity.exe']) });
  assert.equal(userAntigravity.antigravity, true);
});

test('Windows: a Microsoft Store app is known by its package folder, which the user can list', () => {
  const env = { LOCALAPPDATA: 'D:\\Profiles\\me\\Local' };
  const got = desktopApps({ platform: 'win32', home: 'C:\\Users\\me', env, ...disk([], { 'D:\\Profiles\\me\\Local\\Packages': ['Microsoft.WindowsTerminal_8wekyb3d8bbwe', 'OpenAI.ChatGPT-Desktop_2p2nqsd0c76g0', 'Claude_pzs8sxrjxfjjc'] }) });
  assert.deepEqual(got, { claude: true, chatgpt: true, antigravity: false });
  const lookalike = desktopApps({ platform: 'win32', home: 'C:\\Users\\me', env, ...disk([], { 'D:\\Profiles\\me\\Local\\Packages': ['ClaudeFanClub', 'OpenAI.ChatGPTish'] }) });
  assert.deepEqual(lookalike, { claude: false, chatgpt: false, antigravity: false }, 'a package folder is <name>_<publisher>: names alone do not count');
});
