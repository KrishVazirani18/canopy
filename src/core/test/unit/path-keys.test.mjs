// path-keys.mjs: comparing folders the way the computer does. On the Mac a folder is its spelling; on Windows the
// file system ignores case, so a folder spelled in another case is the same folder. Both rules run on any computer.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { fileName, isInside, pathKey, samePath } from '../../path-keys.mjs';

const WIN = { platform: 'win32' };
const MAC = { platform: 'darwin' };

test('a key is the resolved path, and on Windows in one case; nothing that is not a path has one', () => {
  assert.equal(pathKey('/Users/Sam/app/', MAC), '/Users/Sam/app', 'Mac rules on any computer');
  assert.equal(pathKey('/Users/Sam/app/../app', MAC), '/Users/Sam/app');
  assert.equal(pathKey('/Users/Sam/App', WIN), path.win32.resolve('/Users/Sam/App').toLowerCase());
  assert.equal(pathKey('C:/Users/Sam/App/', WIN), 'c:\\users\\sam\\app', 'Windows rules on any computer');
  for (const junk of [null, undefined, '', 7, {}]) assert.equal(pathKey(junk, WIN), null);
});

test('samePath: on Windows the same folder in any case; on the Mac only as spelled', () => {
  assert.equal(samePath('/Users/Sam/app', '/users/sam/APP/', WIN), true);
  assert.equal(samePath('/Users/Sam/app', '/users/sam/APP/', MAC), false);
  assert.equal(samePath('/Users/Sam/app', '/Users/Sam/app/', MAC), true, 'a slash at the end is the same folder');
  assert.equal(samePath('/Users/Sam/app', '/Users/Sam/app2', WIN), false);
  assert.equal(samePath(null, '/a', WIN), false);
  assert.equal(samePath('/a', undefined, MAC), false);
});

test('isInside: the folder itself or anything under it, never a sibling that starts with the same letters', () => {
  assert.equal(isInside('/Users/Sam/app/src/a.ts', '/Users/Sam/app', MAC), true);
  assert.equal(isInside('/Users/Sam/app', '/Users/Sam/app', MAC), true);
  assert.equal(isInside('/Users/Sam/app2/a.ts', '/Users/Sam/app', MAC), false);
  assert.equal(isInside('/Users/Sam/App/src/a.ts', '/Users/Sam/app', MAC), false, 'the Mac compares as spelled');
  assert.equal(isInside('/users/sam/APP/src/a.ts', '/Users/Sam/app', WIN), true, 'Windows does not');
  assert.equal(isInside('/anything', '/', MAC), true, 'everything is under the root');
  assert.equal(isInside(null, '/a', WIN), false);
});

test('real Windows spellings: a drive in any case and with either slash, the drive\'s root, a network share', () => {
  assert.equal(samePath('C:\\a', 'c:/A/', WIN), true);
  assert.equal(samePath('C:\\Users\\a', 'c:/users/a', WIN), true);
  assert.equal(samePath('C:\\a', 'D:\\a', WIN), false, 'another drive');
  assert.equal(samePath('\\\\Server\\Share\\proj', '//server/share/PROJ/', WIN), true);
  assert.equal(isInside('C:\\Users\\a\\b', 'C:\\Users\\a', WIN), true);
  assert.equal(isInside('c:/users/A/b/c.ts', 'C:\\Users\\a\\', WIN), true);
  assert.equal(isInside('C:\\Users\\ab', 'C:\\Users\\a', WIN), false, 'a sibling that starts the same');
  assert.equal(isInside('C:\\anything\\x', 'C:\\', WIN), true, 'everything on the drive is under its root');
  assert.equal(isInside('D:\\anything', 'C:\\', WIN), false);
  assert.equal(isInside('\\\\server\\share\\proj\\a.ts', '\\\\SERVER\\share\\proj', WIN), true);
  assert.equal(isInside('\\\\server\\other\\a.ts', '\\\\server\\share', WIN), false);
});

test('fileName: the last part of a path; on Windows after either slash, on the Mac only after /', () => {
  assert.equal(fileName('C:\\Users\\Sam\\app\\auth.js', 'win32'), 'auth.js');
  assert.equal(fileName('C:/Users/Sam/app/auth.js', 'win32'), 'auth.js');
  assert.equal(fileName('/Users/sam/app/auth.js', 'darwin'), 'auth.js');
  assert.equal(fileName('/Users/sam/odd\\name.js', 'darwin'), 'odd\\name.js', 'a backslash is part of a Mac file name');
  assert.equal(fileName(undefined, 'win32'), '');
});
