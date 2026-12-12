// JSON-RPC 2.0 over a pipe, the way `agy acp` speaks the Agent Client Protocol: one JSON object per line, with the
// `"jsonrpc":"2.0"` field on every message, requests in both directions.
//
// This is codex-rpc.mjs's RpcPeer with three differences, made in a subclass so Codex's wire is untouched:
//  - every message written carries `"jsonrpc":"2.0"`;
//  - a line that is not JSON at all (agy prints a sign-in link as a plain line: "Open the following link to
//    authenticate the ACP server: <url>") goes whole to `onText` (up to TEXT_KEEP characters, colour codes taken out),
//    not cut to 200 characters as garbage. Without an `onText` it is garbage, as in RpcPeer;
//  - an answer too long to read is still matched to its request when it opens with the `jsonrpc` field and then its
//    id. (agy 1.5.29 writes its id last, `{"jsonrpc":"2.0","result":{…},"id":1}`: such an answer cannot be told from
//    its head, and its request waits out its own time limit. No ACP answer is anywhere near that size: the long
//    parts of a conversation arrive as `session/update` notifications.)
// Everything else is RpcPeer's contract: feed() never throws, request() always settles (timeout, rpc, too-large,
// closed), the server's own request ids may overlap with ours (a line with `method` is a request or a notification,
// one without is an answer), and a handler that throws never breaks the reader.
// No process and no file access here, so all of it is unit-testable with strings.
import { RpcPeer, rpcError } from './codex-rpc.mjs';

export { rpcError };

/** What a plain line handed to onText keeps at most. A sign-in address is long; a page of output is not wanted. */
export const TEXT_KEEP = 4096;

/** Error codes ACP uses beyond JSON-RPC's own. */
export const ACP_CODES = Object.freeze({
  authRequired: -32000,     // the agent wants `authenticate` first
  resourceNotFound: -32002, // a file the agent asked for is not there
  invalidParams: -32602,
  methodNotFound: -32601,
  internal: -32603,
});

// An answer opens with its id, after the `jsonrpc` field when there is one: `{"jsonrpc":"2.0","id":12,"result":…`.
const ANSWER_HEAD = /^\s*\{\s*(?:"jsonrpc"\s*:\s*"[^"]*"\s*,\s*)?"id"\s*:\s*(-?\d+|"(?:[^"\\]|\\.)*")\s*,\s*(?:"jsonrpc"\s*:\s*"[^"]*"\s*,\s*)?"(?:result|error)"/;
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;
const isPlain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);

export class AcpPeer extends RpcPeer {
  /**
   * @param {{
   *   write: (line: string) => unknown,
   *   onNotification?: (method: string, params: any, msg: object) => void,
   *   onRequest?: (id: string | number, method: string, params: any, msg: object) => void,
   *   onText?: (text: string) => void,                      a whole line that is not JSON, as a person would read it
   *   onGarbage?: (text: string, why: string) => void,
   *   timeoutMs?: number,
   * }} opts
   */
  constructor({ onText, ...opts } = {}) {
    super(opts);
    this.onText = typeof onText === 'function' ? onText : null;
    this.texts = 0;
  }

  line(raw) {
    const text = String(raw).replace(ANSI, '').trim();
    if (!text) return;
    // Anything that does not even open like JSON is words for a person: handed on whole, never parsed.
    if (this.onText && text[0] !== '{' && text[0] !== '[') {
      this.lastLineAt = Date.now();
      this.texts += 1;
      this.call(this.onText, text.slice(0, TEXT_KEEP));
      return;
    }
    super.line(text);
  }

  tooLong(head) {
    this.bad('', 'a line was too long to be a message');
    let id;
    try { const m = ANSWER_HEAD.exec(String(head).slice(0, 400)); if (m) id = JSON.parse(m[1]); } catch { id = undefined; }
    const w = id === undefined ? null : this.waiting.get(id);
    if (!w) return;
    this.waiting.delete(id);
    clearTimeout(w.timer);
    w.reject(rpcError('too-large', `${w.method} answered with more than can be read at once`, { method: w.method }));
  }

  send(obj) {
    if (!isPlain(obj)) return false;
    return super.send({ jsonrpc: '2.0', ...obj });
  }
}
