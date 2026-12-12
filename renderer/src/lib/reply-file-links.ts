import type { Nodes, Root } from 'hast';

// A Markdown link to a local document can be absolute or relative to the chat's folder.
export function localReplyPath(href: string): string | null {
  let file: string;
  try { file = decodeURIComponent(href.split(/[?#]/, 1)[0]); } catch { return null; }
  if (!file || file !== file.trim() || /^(?:[a-z][a-z0-9+.-]*:|\/\/)|[\\\u0000-\u001f\u007f]/i.test(file)) return null;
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

// Resolve document links before Markdown normalizes dot segments against the window URL.
export function rehypeLocalFileLinks(cwd: string | null | undefined) {
  return () => (tree: Root) => {
    const base = cwd ? cwd.split('/').map(encodeURIComponent).join('/').replace(/\/$/, '') : null;
    function normalize(node: Nodes) {
      if (node.type === 'element' && node.tagName === 'a') {
        const href = node.properties.href;
        const local = typeof href === 'string' ? fileUrlPath(href) : null;
        if (local) node.properties.href = local;
        else if (base && typeof href === 'string' && !href.startsWith('/') && !href.startsWith('~/') && localReplyPath(href)) {
          node.properties.href = base + '/' + href;
        }
      }
      if ('children' in node) node.children.forEach(normalize);
    }
    normalize(tree);
  };
}
