// remote-path.mjs: which paths a chat named would make Windows connect to another computer (and offer it the user's
// sign-in), in every spelling Windows accepts. Nothing here touches the disk or the network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chatFile, mayTouch, remoteFileUrl, remotePath, trustedRemote } from '../../remote-path.mjs';

const REMOTE = [
  '\\\\host\\share\\x.pdf', '\\\\host@SSL\\share\\x.pdf', '\\\\host@SSL@443\\DavWWWRoot\\x.pdf', '\\\\10.0.0.5\\c$\\x',
  '//host/share/x.pdf', '\\/host/share/x.pdf', '/\\host\\share\\x.pdf',
  '\\\\?\\UNC\\host\\share\\x.pdf', '//?/UNC/host/share/x.pdf', '\\\\.\\UNC\\host\\share\\x.pdf', '\\\\.\\pipe\\x', '\\\\?\\C:\\x.pdf',
  '\\??\\UNC\\host\\share\\x.pdf', '  \\\\host\\share\\x.pdf',
  'file://host/share/x.pdf', 'FILE://host/share/x.pdf', 'file:////host/share/x.pdf', 'file:///%5C%5Chost/share/x.pdf', 'file:///%2F%2Fhost/share',
];
const LOCAL = ['C:\\Users\\Sam\\x.pdf', 'c:/Users/Sam/x.pdf', 'Z:\\mapped\\x.pdf', '\\Users\\Sam\\x.pdf', 'docs\\x.pdf', '~\\x.pdf',
  'file:///C:/Users/Sam/x.pdf', 'file://localhost/C:/x.pdf', 'https://host/share/x.pdf', '', null, undefined, 42];

test('on Windows every spelling of a path on another computer, or of a device, is remote', () => {
  for (const p of REMOTE) assert.equal(remotePath(p, 'win32'), true, JSON.stringify(p));
  for (const p of LOCAL) assert.equal(remotePath(p, 'win32'), false, JSON.stringify(p));
});

test('a Mac has no such paths: //host/x is a folder there, and nothing changes', () => {
  for (const p of [...REMOTE, ...LOCAL]) assert.equal(remotePath(p, 'darwin'), false, JSON.stringify(p));
  for (const p of REMOTE.filter((x) => /^file:/i.test(x))) assert.equal(remoteFileUrl(p, 'darwin'), false, p);
  assert.equal(chatFile('//host/share/x.pdf', { cwd: '/Users/sam/app', home: '/Users/sam', platform: 'darwin' }), '//host/share/x.pdf');
  assert.equal(chatFile('~/x.png', { cwd: '/Users/sam/app', home: '/Users/sam', platform: 'darwin' }), '/Users/sam/x.png');
  assert.equal(chatFile('a/x.png', { cwd: '/Users/sam/app', home: '/Users/sam', platform: 'darwin' }), '/Users/sam/app/a/x.png');
});

test('file addresses: a host, or two slashes after file:///, name another computer', () => {
  assert.equal(remoteFileUrl(new URL('file://host/share/x'), 'win32'), true);
  assert.equal(remoteFileUrl('file:///C:/x', 'win32'), false);
  assert.equal(remoteFileUrl('https://host/x', 'win32'), false);
  assert.equal(remoteFileUrl('not a url', 'win32'), false);
});

test('a remote file is trusted only inside a remote folder the user chose (the chat\'s, home), however it is spelled', () => {
  const cwd = '\\\\fileserver\\Projects\\case';
  assert.equal(trustedRemote('\\\\FILESERVER\\projects\\case\\cv.pdf', [cwd], 'win32'), true);
  assert.equal(trustedRemote('//fileserver/Projects/case/sub/cv.pdf', [cwd], 'win32'), true);
  assert.equal(trustedRemote('\\\\fileserver\\Projects\\case', [cwd], 'win32'), true);
  assert.equal(trustedRemote('\\\\fileserver\\Projects\\case2\\x.pdf', [cwd], 'win32'), false, 'a sibling that starts the same');
  assert.equal(trustedRemote('\\\\fileserver\\Projects\\case\\..\\other\\x.pdf', [cwd], 'win32'), false, '.. climbs out');
  assert.equal(trustedRemote('\\\\attacker\\Projects\\case\\x.pdf', [cwd], 'win32'), false);
  assert.equal(trustedRemote('\\\\fileserver\\Projects\\case\\x.pdf', ['C:\\Users\\Sam', null, undefined, ''], 'win32'), false, 'a local root trusts no server');
  assert.equal(trustedRemote('\\\\?\\UNC\\fileserver\\Projects\\case\\x', ['\\\\?\\UNC\\fileserver\\Projects'], 'win32'), false, 'never a device spelling');
  assert.equal(mayTouch('C:\\x.pdf', [], 'win32'), true);
  assert.equal(mayTouch('\\\\host\\s\\x.pdf', [], 'win32'), false);
});

test('chatFile: a path a chat named, made whole; null for one on another computer outside the chat\'s folder and home', () => {
  const at = { cwd: 'C:\\Users\\Sam\\app', home: 'C:\\Users\\Sam', platform: 'win32' };
  assert.equal(chatFile('shots\\a.png', at), 'C:\\Users\\Sam\\app\\shots\\a.png');
  assert.equal(chatFile('Z:\\shared\\a.png', at), 'Z:\\shared\\a.png', 'a mapped drive is a drive');
  for (const p of REMOTE) assert.equal(chatFile(p, at), null, JSON.stringify(p));
  assert.equal(chatFile('', at), null);
  const onServer = { cwd: '\\\\fileserver\\Projects\\case', home: 'C:\\Users\\Sam', platform: 'win32' };
  assert.equal(chatFile('shots\\a.png', onServer), '\\\\fileserver\\Projects\\case\\shots\\a.png', 'the chat\'s own folder on a server');
  assert.equal(chatFile('\\\\fileserver\\Projects\\other\\a.png', onServer), null);
});
