import type { Nodes, Root } from 'hast';

// How a file on this computer travels through Markdown. The renderer's safety filter reads `C:\x` as an address with
// the scheme "c:" and blocks it, and knows nothing of relative pictures or file:. So before the filter runs, every
// local link and picture is written one way it lets through, a path from the root: /Users/k/a.png, /C:/Users/k/a.png,
// /~/a.png. localReplyPath reads it back. A network path (\\server\share) is never written this way, so it stays
// blocked: on Windows, just looking at one offers that server the user's sign-in.
//
//   repairFilePaths(md, cwd)     before Markdown: backslashes and spaces it would lose
//   rehypeLocalFileLinks         before the filter: links and pictures in the form above
//   localReplyPath(href)         after it: the path to open, or null for a web address
//   replyImageUrl(path)          the address main serves a local picture from (src/preview.mjs serve)
//   windowsCodePath(text)        a Windows path written as inline code

const DRIVE = /^[a-z]:[\\/]/i;
const encodePath = (file: string) => file.split('/').map(encodeURIComponent).join('/');

// A Markdown link to a local document can be absolute or relative to the chat's folder.
export function localReplyPath(href: string): string | null {
  let file: string;
  try { file = decodeURIComponent(href.split(/[?#]/, 1)[0]); } catch { return null; }
  if (!file || file !== file.trim() || /^(?:[a-z][a-z0-9+.-]*:|\/\/)|[\\\u0000-\u001f\u007f]/i.test(file)) return null;
  if (/^\/(?:[a-z]:|~)\//i.test(file)) return file.slice(1);
  return file.startsWith('/') || /\.[\w+-]+(?::\d+(?::\d+)?)?$/.test(file) ? file : null;
}

// A `file:///abs/path` link (Antigravity writes its file links so) as the plain path Canopy opens: the link check
// after this blocks every scheme it does not know, `file:` included. Null for anything else.
export function fileUrlPath(href: string): string | null {
  if (!/^file:\/\//i.test(href)) return null;
  try {
    const u = new URL(href);
    if (u.protocol !== 'file:' || (u.hostname && u.hostname !== 'localhost') || !u.pathname.startsWith('/')) return null;
    return u.pathname + u.hash;
  } catch { return null; }
}

// C:\a\b.png or C:/a/b.png as /C:/a/b.png, keeping a #L12 at the end.
function drivePath(href: string): string | null {
  const [, address, hash] = /^([^#]*)(#.*)?$/s.exec(href)!;
  let file: string;
  try { file = decodeURIComponent(address); } catch { file = address; }
  return DRIVE.test(file) ? `/${file.slice(0, 2)}${encodePath(file.slice(2).replace(/[\\/]+/g, '/'))}${hash ?? ''}` : null;
}

function folderBase(cwd: string | null | undefined): string | null {
  if (!cwd) return null;
  const base = DRIVE.test(cwd) ? drivePath(cwd.replace(/#/g, '%23')) : cwd.startsWith('/') ? encodePath(cwd) : null;
  return base && base.replace(/\/$/, '');
}

// Resolve document links and pictures before Markdown normalizes dot segments against the window URL. The folder is
// an option, not a closure: Streamdown reuses a processor for plugins of the same name and options, so a closure would
// resolve this chat's links against whichever chat was drawn first.
export function rehypeLocalFileLinks({ cwd }: { cwd: string | null }) {
  const base = folderBase(cwd);
  function rooted(href: string): string | null {
    const whole = fileUrlPath(href) ?? drivePath(href);
    if (whole) return whole;
    if (href.startsWith('~/')) return `/${href}`;
    return base !== null && !href.startsWith('/') && localReplyPath(href) ? `${base}/${href}` : null;
  }
  return (tree: Root) => {
    function normalize(node: Nodes) {
      if (node.type === 'element') {
        const key = node.tagName === 'a' ? 'href' : node.tagName === 'img' ? 'src' : null;
        const value = key && node.properties[key];
        const local = typeof value === 'string' ? rooted(value) : null;
        if (key && local) node.properties[key] = local;
      }
      if ('children' in node) node.children.forEach(normalize);
    }
    normalize(tree);
  };
}

// Code is matched first, so nothing inside it is touched; then where a link or picture points: <…>, or bare with
// spaces and one level of parentheses, and an optional "title".
const TARGETS = new RegExp(
  [
    String.raw`^ {0,3}(\`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\1[\`~]*[ \t]*(?=\n|$)|(?![\s\S]))`,
    String.raw`(\`+)[\s\S]*?\2`,
    String.raw`\]\([ \t]*(?:<([^<>\n]+)>|((?:[^()<>"\n]|\([^()<>"\n]*\))+?))([ \t]+"[^"\n]*")?[ \t]*\)`,
  ].join('|'),
  'gm',
);

/** Markdown drops some backslashes (C:\Users\k\.codex) and does not read a path with a space as a link at all. */
export function repairFilePaths(md: string, cwd?: string | null): string {
  if (!md.includes('](')) return md;
  const windows = !!cwd && DRIVE.test(cwd);
  return md.replace(TARGETS, (whole, _fence, _ticks, angled: string | undefined, bare: string | undefined, title = '') => {
    const to = angled ?? bare;
    if (to === undefined) return whole; // code
    if (DRIVE.test(to) || (windows && /^(?:~|\.{1,2}|[\w.@+-][\w.@+ -]*)\\[^\\]/.test(to))) {
      // A # in a folder's name is part of the path; one at the end is a place in the file.
      return `](<${to.replace(/\\+/g, '/').replace(/#(?=.*\/)/g, '%23')}>${title})`;
    }
    if (bare === undefined || !bare.includes(' ')) return whole;
    const path = /^(?:\/|~\/|\.{1,2}\/)[^\s/]/.test(bare) || (/^[\w.@+-][^:]*\/[^:]*\.\w+$/.test(bare));
    return path ? `](<${bare}>${title})` : whole;
  });
}

export const replyImageUrl = (path: string) => `canopy-preview://reply/?path=${encodeURIComponent(path)}`;

/** `C:\work\a.ts:12` in inline code, as a path to open; a command line (spaces, then a flag) is not one. */
export function windowsCodePath(text: string): string | null {
  const file = text.trim().replace(/:\d+(?::\d+)?$/, '');
  return DRIVE.test(file) && file.length > 3 && !/[<>"|?*\n:]| [-/]/.test(file.slice(2)) ? file : null;
}
