// Files a reply names, through the real Markdown renderer and its safety filter: every way a model writes a local link
// or picture ends as the path Canopy opens, on a Mac and on Windows, and what should stay blocked does.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Streamdown } from 'streamdown';
import { localReplyPath, repairFilePaths, replyImageUrl, windowsCodePath } from '../../../../renderer/src/lib/reply-file-links.ts';
import { replySafety } from '../../../../renderer/src/lib/reply-safety.ts';

const MAC = '/Users/sam/proj', WIN = 'C:\\Users\\Sam\\my proj';
/** What a link or picture ends as: { path } for a local file, { url } for the web, 'blocked', or 'text'. */
function drawn(md, cwd) {
  let got = 'text';
  const take = (key) => (props) => { const path = localReplyPath(props[key] ?? ''); got = path ? { path } : { url: props[key] }; return null; };
  const html = renderToStaticMarkup(createElement(Streamdown, { rehypePlugins: replySafety(cwd), components: { a: take('href'), img: take('src') }, children: repairFilePaths(md, cwd) }));
  return /blocked/i.test(html) ? 'blocked' : got;
}
const both = (to, cwd, path) => { for (const bang of ['', '!']) assert.deepEqual(drawn(`${bang}[T](${to})`, cwd), { path }, `${bang}[T](${to})`); };

test('Windows: a file by its whole path, however it is written', () => {
  both('C:\\Users\\Sam\\a.png', WIN, 'C:/Users/Sam/a.png');
  both('C:/Users/Sam/a.png', WIN, 'C:/Users/Sam/a.png');
  both('C:\\\\Users\\\\Sam\\\\a.png', WIN, 'C:/Users/Sam/a.png');
  both('C:\\Users\\Sam\\.codex\\_out\\a.png', WIN, 'C:/Users/Sam/.codex/_out/a.png');
  both('C:\\Users\\Sam\\my pics\\a (1).png', WIN, 'C:/Users/Sam/my pics/a (1).png');
  both('<C:\\Users\\Sam\\my pics\\a.png>', WIN, 'C:/Users/Sam/my pics/a.png');
  both('C:\\work\\#1 job\\a.png', WIN, 'C:/work/#1 job/a.png');
  both('file:///C:/Users/Sam/my%20pics/a.png', WIN, 'C:/Users/Sam/my pics/a.png');
  both('/C:/Users/Sam/a.png', WIN, 'C:/Users/Sam/a.png');
  both('C:\\Users\\Sam\\a.png "A title"', WIN, 'C:/Users/Sam/a.png');
});

test('Windows: a file from the chat\'s folder', () => {
  both('a.png', WIN, 'C:/Users/Sam/my proj/a.png');
  both('./out/a.png', WIN, 'C:/Users/Sam/my proj/out/a.png');
  both('out\\my pics\\a.png', WIN, 'C:/Users/Sam/my proj/out/my pics/a.png');
  both('..\\_a.png', WIN, 'C:/Users/Sam/_a.png');
  both('~\\a.png', WIN, '~/a.png');
});

test('Mac: whole, relative, home and file: paths, with spaces or not', () => {
  both('/Users/sam/a.png', MAC, '/Users/sam/a.png');
  both('/Users/sam/my pics/a.png', MAC, '/Users/sam/my pics/a.png');
  both('file:///Users/sam/a.png', MAC, '/Users/sam/a.png');
  both('a.png', MAC, '/Users/sam/proj/a.png');
  both('./a.png', MAC, '/Users/sam/proj/a.png');
  both('out/my pics/a.png', MAC, '/Users/sam/proj/out/my pics/a.png');
  both('~/a.png', MAC, '~/a.png');
});

test('a relative link belongs to its own chat, whichever chat was drawn first', () => {
  for (const cwd of ['/work/one', '/work/two', '/work/one']) assert.deepEqual(drawn('[T](out/a.md)', cwd), { path: `${cwd}/out/a.md` });
});

test('the web and pictures in the reply itself still work; unsafe and network addresses stay blocked', () => {
  const data = 'data:image/png;base64,iVBORw0KGgo=';
  assert.deepEqual(drawn(`![T](${data})`, WIN), { url: data });
  assert.deepEqual(drawn('![T](https://example.org/a.png)', WIN), { url: 'https://example.org/a.png' });
  for (const md of [`[T](${data})`, '![T](data:text/html,x)', '[T](javascript:alert(1))', '![T](file://host/share/a.png)', '![T](\\\\host\\share\\a.png)', '![T](<\\\\\\\\host\\share\\a.png>)', '![T](sandbox:/mnt/a.png)']) {
    assert.equal(drawn(md, WIN), 'blocked', md);
  }
  const slashes = drawn('![T](//host/share/a.png)', WIN);
  assert.ok(slashes === 'blocked' || !/^[\\/]{2}/.test(slashes.path ?? ''), 'never a network path');
});

test('repair leaves code, ordinary links and prose as written', () => {
  for (const md of ['`[a](C:\\x\\.b)`', '```\n[a](C:\\x\\.b)\n```', '[a](https://x.org/a "T")', '[a](out/foo\\_bar.md)', 'f[0](see the note)', '[a](/Users/sam/a.md#L4)']) {
    assert.equal(repairFilePaths(md, MAC), md);
  }
  assert.equal(repairFilePaths('[a](C:\\x\\.b\\c.ts#L4) and [b](C:\\y.md)', WIN), '[a](<C:/x/.b/c.ts#L4>) and [b](<C:/y.md>)');
});

test('a Windows path in inline code opens; a command line does not', () => {
  assert.equal(windowsCodePath('C:\\work\\my app\\a.ts:12'), 'C:\\work\\my app\\a.ts');
  for (const t of ['C:\\', 'C:\\a.exe --help', 'C:\\a.exe /S', 'src\\a.ts', '\\\\host\\a.ts', 'C:\\a | b']) assert.equal(windowsCodePath(t), null, t);
  assert.equal(replyImageUrl('C:/a #1.png'), 'canopy-preview://reply/?path=C%3A%2Fa%20%231.png');
});
