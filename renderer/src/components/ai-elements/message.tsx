import { Button } from "@/components/ui/button";
import {
  ButtonGroup,
  ButtonGroupText,
} from "@/components/ui/button-group";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { cjk } from "@streamdown/cjk";
import { code } from "@streamdown/code";
import { math } from "@streamdown/math";
import { createMermaidPlugin } from "@streamdown/mermaid";
import type { UIMessage } from "ai";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import type { ComponentProps, HTMLAttributes, ReactElement } from "react";
import {
  createContext,
  isValidElement,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Streamdown, defaultComponents, defaultRemarkPlugins, type Components, type LinkSafetyModalProps } from "streamdown";
import { RunnableCode, RunnableReplies } from "@/components/canopy/run-block";
import { runsLanguage } from "@/lib/run-langs";
import { plainCommand } from "@/lib/run-report";
import { LinkConfirm, opensTrusted } from "@/components/canopy/link-confirm";
import { ReplySources, splitSources } from "@/components/canopy/reply-sources";
import { normalizeMath } from "@/lib/math-delimiters";
import { ChatFolderContext } from "@/lib/pane";
import { openReplyPath } from "@/lib/rich-reply";
import { localReplyPath, repairFilePaths, replyImageUrl } from "@/lib/reply-file-links";
import { replySafety } from "@/lib/reply-safety";
import { remarkVisualizeReferences } from "@/lib/visualize-reference";
import { systemWords } from "@/lib/platform";

export type MessageProps = HTMLAttributes<HTMLDivElement> & {
  from: UIMessage["role"];
};

export const Message = ({ className, from, ...props }: MessageProps) => (
  <div
    className={cn(
      "group flex w-full max-w-[95%] flex-col gap-2",
      from === "user" ? "is-user ml-auto justify-end" : "is-assistant",
      className
    )}
    {...props}
  />
);

export type MessageContentProps = HTMLAttributes<HTMLDivElement>;

export const MessageContent = ({
  children,
  className,
  ...props
}: MessageContentProps) => (
  <div
    className={cn(
      "is-user:dark flex w-fit min-w-0 max-w-full flex-col gap-2 overflow-hidden text-body",
      "group-[.is-user]:ml-auto group-[.is-user]:rounded-lg group-[.is-user]:bg-secondary group-[.is-user]:px-4 group-[.is-user]:py-3 group-[.is-user]:text-foreground",
      "group-[.is-assistant]:text-foreground",
      className
    )}
    {...props}
  >
    {children}
  </div>
);

export type MessageActionsProps = ComponentProps<"div">;

export const MessageActions = ({
  className,
  children,
  ...props
}: MessageActionsProps) => (
  <div className={cn("flex items-center gap-1", className)} {...props}>
    {children}
  </div>
);

export type MessageActionProps = ComponentProps<typeof Button> & {
  tooltip?: string;
  label?: string;
};

export const MessageAction = ({
  tooltip,
  children,
  label,
  variant = "ghost",
  size = "icon-sm",
  ...props
}: MessageActionProps) => {
  const button = (
    <Button size={size} type="button" variant={variant} {...props}>
      {children}
      <span className="sr-only">{label || tooltip}</span>
    </Button>
  );

  if (tooltip) {
    return (
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>{button}</TooltipTrigger>
          <TooltipContent>
            <p>{tooltip}</p>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }

  return button;
};

interface MessageBranchContextType {
  currentBranch: number;
  totalBranches: number;
  goToPrevious: () => void;
  goToNext: () => void;
  branches: ReactElement[];
  setBranches: (branches: ReactElement[]) => void;
}

const MessageBranchContext = createContext<MessageBranchContextType | null>(
  null
);

const useMessageBranch = () => {
  const context = useContext(MessageBranchContext);

  if (!context) {
    throw new Error(
      "MessageBranch components must be used within MessageBranch"
    );
  }

  return context;
};

export type MessageBranchProps = HTMLAttributes<HTMLDivElement> & {
  defaultBranch?: number;
  onBranchChange?: (branchIndex: number) => void;
};

export const MessageBranch = ({
  defaultBranch = 0,
  onBranchChange,
  className,
  ...props
}: MessageBranchProps) => {
  const [currentBranch, setCurrentBranch] = useState(defaultBranch);
  const [branches, setBranches] = useState<ReactElement[]>([]);

  const handleBranchChange = useCallback(
    (newBranch: number) => {
      setCurrentBranch(newBranch);
      onBranchChange?.(newBranch);
    },
    [onBranchChange]
  );

  const goToPrevious = useCallback(() => {
    const newBranch =
      currentBranch > 0 ? currentBranch - 1 : branches.length - 1;
    handleBranchChange(newBranch);
  }, [currentBranch, branches.length, handleBranchChange]);

  const goToNext = useCallback(() => {
    const newBranch =
      currentBranch < branches.length - 1 ? currentBranch + 1 : 0;
    handleBranchChange(newBranch);
  }, [currentBranch, branches.length, handleBranchChange]);

  const contextValue = useMemo<MessageBranchContextType>(
    () => ({
      branches,
      currentBranch,
      goToNext,
      goToPrevious,
      setBranches,
      totalBranches: branches.length,
    }),
    [branches, currentBranch, goToNext, goToPrevious]
  );

  return (
    <MessageBranchContext.Provider value={contextValue}>
      <div
        className={cn("grid w-full gap-2 [&>div]:pb-0", className)}
        {...props}
      />
    </MessageBranchContext.Provider>
  );
};

export type MessageBranchContentProps = HTMLAttributes<HTMLDivElement>;

export const MessageBranchContent = ({
  children,
  ...props
}: MessageBranchContentProps) => {
  const { currentBranch, setBranches, branches } = useMessageBranch();
  const childrenArray = useMemo(
    () => (Array.isArray(children) ? children : [children]),
    [children]
  );

  // Use useEffect to update branches when they change
  useEffect(() => {
    if (branches.length !== childrenArray.length) {
      setBranches(childrenArray);
    }
  }, [childrenArray, branches, setBranches]);

  return childrenArray.map((branch, index) => (
    <div
      className={cn(
        "grid gap-2 overflow-hidden [&>div]:pb-0",
        index === currentBranch ? "block" : "hidden"
      )}
      key={branch.key}
      {...props}
    >
      {branch}
    </div>
  ));
};

export type MessageBranchSelectorProps = ComponentProps<typeof ButtonGroup>;

export const MessageBranchSelector = ({
  className,
  ...props
}: MessageBranchSelectorProps) => {
  const { totalBranches } = useMessageBranch();

  // Don't render if there's only one branch
  if (totalBranches <= 1) {
    return null;
  }

  return (
    <ButtonGroup
      className={cn(
        "[&>*:not(:first-child)]:rounded-l-md [&>*:not(:last-child)]:rounded-r-md",
        className
      )}
      orientation="horizontal"
      {...props}
    />
  );
};

export type MessageBranchPreviousProps = ComponentProps<typeof Button>;

export const MessageBranchPrevious = ({
  children,
  ...props
}: MessageBranchPreviousProps) => {
  const { goToPrevious, totalBranches } = useMessageBranch();

  return (
    <Button
      aria-label="Previous branch"
      disabled={totalBranches <= 1}
      onClick={goToPrevious}
      size="icon-sm"
      type="button"
      variant="ghost"
      {...props}
    >
      {children ?? <ChevronLeftIcon size={14} />}
    </Button>
  );
};

export type MessageBranchNextProps = ComponentProps<typeof Button>;

export const MessageBranchNext = ({
  children,
  ...props
}: MessageBranchNextProps) => {
  const { goToNext, totalBranches } = useMessageBranch();

  return (
    <Button
      aria-label="Next branch"
      disabled={totalBranches <= 1}
      onClick={goToNext}
      size="icon-sm"
      type="button"
      variant="ghost"
      {...props}
    >
      {children ?? <ChevronRightIcon size={14} />}
    </Button>
  );
};

export type MessageBranchPageProps = HTMLAttributes<HTMLSpanElement>;

export const MessageBranchPage = ({
  className,
  ...props
}: MessageBranchPageProps) => {
  const { currentBranch, totalBranches } = useMessageBranch();

  return (
    <ButtonGroupText
      className={cn(
        "border-none bg-transparent text-muted-foreground shadow-none",
        className
      )}
      {...props}
    >
      {currentBranch + 1} of {totalBranches}
    </ButtonGroupText>
  );
};

export type MessageResponseProps = ComponentProps<typeof Streamdown>;

// Diagrams draw in Canopy's own type, with labels as SVG text. Mermaid's HTML labels wrap only when a label measures
// exactly its 200px limit, and Canopy's window zoom (1/0.9) makes that 199.997, so long labels never wrapped and were
// cut off. SVG labels wrap by measuring words, which zoom doesn't upset.
const mermaid = createMermaidPlugin({
  config: { fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif', htmlLabels: false, flowchart: { htmlLabels: false } },
});
const streamdownPlugins = { cjk, code, math, mermaid };
// A shell block in a chat's reply gets a Run button (run-block.tsx), and on Windows a PowerShell or Command Prompt
// block too (lib/run-langs.ts); every other code block is Streamdown's own.
const DefaultCode = defaultComponents.code as React.ComponentType<Record<string, unknown>>;
function Code(props: Record<string, unknown> & { className?: string; children?: React.ReactNode; node?: { properties?: { metastring?: string } } }) {
  const runnable = useContext(RunnableReplies);
  const language = /language-([^\s]+)/.exec(props.className ?? "")?.[1] ?? "";
  if (!runnable || !("data-block" in props) || !runsLanguage(language)) return <DefaultCode {...props} />;
  const kid = props.children;
  const code = typeof kid === "string" ? kid
    : isValidElement<{ children?: unknown }>(kid) && typeof kid.props.children === "string" ? kid.props.children : "";
  // Commands are drawn as a command block with Run (run-block.tsx): a shell block of a few lines, or a block with no
  // language that reads as commands (lib/run-report.ts plainCommand). A long script stays an ordinary code block.
  const command = language ? (code.replace(/\s+$/, "").split("\n").length <= 12 ? code.replace(/\s+$/, "") : null) : plainCommand(code);
  if (command === null) return <DefaultCode {...props} />;
  const line = /startLine=(\d+)/.exec(props.node?.properties?.metastring ?? "")?.[1];
  return <RunnableCode code={code} command={command} language={language} startLine={line ? Number(line) : undefined} />;
}
const DefaultLink = defaultComponents.a;
function ReplyLink(props: ComponentProps<typeof DefaultLink>) {
  const { children, href } = props;
  const path = href && localReplyPath(href);
  if (path) {
    return <a href={href} title={`${systemWords().altClick} to show in ${systemWords().files}`} onClick={(e) => {
      e.preventDefault();
      void openReplyPath(path, e.altKey, e.currentTarget);
    }} onAuxClick={(e) => e.preventDefault()}>{children}</a>;
  }
  return <DefaultLink {...props} />;
}
const DefaultImage = defaultComponents.img as React.ComponentType<ComponentProps<"img">>;
// A picture on this computer, served by main (src/preview.mjs). Click opens it. One that isn't there is named, with
// where it was meant to be, rather than left as a broken picture.
function LocalImage({ path, alt }: { path: string; alt?: string }) {
  const [missing, setMissing] = useState(false);
  if (missing) {
    return <span className="text-muted-foreground text-[0.92em] wrap-anywhere">{alt ? `${alt} · ` : ""}Couldn’t show {path}</span>;
  }
  return <img src={replyImageUrl(path)} alt={alt ?? ""} title={path} className="my-4 block h-auto max-w-full cursor-pointer rounded-lg"
    onError={() => setMissing(true)}
    onClick={(e) => { if (!e.currentTarget.closest("a")) void openReplyPath(path, e.altKey, e.currentTarget); }} />;
}
function ReplyImage(props: ComponentProps<"img"> & { node?: unknown }) {
  const path = typeof props.src === "string" ? localReplyPath(props.src) : null;
  return path ? <LocalImage key={path} path={path} alt={props.alt} /> : <DefaultImage {...props} />;
}
const COMPONENTS: Components = { code: Code as Components["code"], a: ReplyLink, img: ReplyImage as Components["img"] };
const SOURCE_COMPONENTS: Components = { a: ReplyLink, img: ReplyImage as Components["img"] };
const REMARK_PLUGINS = [...Object.values(defaultRemarkPlugins), remarkVisualizeReferences];
// Links ask first in Canopy's own dialog; sites you've chosen to trust open straight away.
const LINK_SAFETY = { enabled: true, onLinkCheck: opensTrusted, renderModal: (p: LinkSafetyModalProps) => <LinkConfirm {...p} /> };

/** A plain block is prose when nothing in it is laid out by position: no box or arrow characters, no pipes or
 *  plus-dash corners, no runs of spaces inside a line, no tree branches. Lists and quotes are fine. */
const DRAWN = /[\u2500-\u257f\u2580-\u259f\u2190-\u21ff\u25a0-\u25ff]|\||\+-|-\+|\S {2,}\S|^\s*[`\\]--/m;
export function isProse(text: string): boolean {
  const t = text.trim();
  return !!t && !DRAWN.test(t);
}

/** Plain text blocks (diagrams, trees) that are wider than the column shrink their type to fit, down to 9px, so
 *  they read whole instead of scrolling sideways. Re-measured whenever the content or the column width changes. */
function useFitFigures(ref: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let frame = 0;
    const fit = () => {
      frame = 0;
      const pres = root.querySelectorAll<HTMLElement>('[data-streamdown="code-block"][data-language=""] pre');
      if (!pres.length) return;
      for (const pre of pres) {
        const box = pre.closest<HTMLElement>('[data-streamdown="code-block-body"]');
        if (!box) continue;
        // Words, not a drawing (a draft message, a note): it wraps at full size like text. Shrinking it only made
        // tiny type that still scrolled sideways.
        if (isProse(pre.textContent ?? "")) {
          pre.style.removeProperty("--fig-size");
          pre.dataset.wrap = "";
          continue;
        }
        delete pre.dataset.wrap;
        pre.style.removeProperty("--fig-size");
        const pad = 32; // the body's 16px padding each side
        const room = box.clientWidth - pad, need = box.scrollWidth - pad;
        if (need > room + 1 && room > 0) pre.style.setProperty("--fig-size", `${Math.max(9, Math.floor(13 * (room / need) * 10) / 10)}px`);
      }
    };
    const soon = () => { if (!frame) frame = requestAnimationFrame(fit); };
    soon();
    // Code blocks finish rendering after the text (highlighting loads lazily), and the column can change width.
    const widthHost = root.parentElement ?? root;
    let lastW = Math.round(widthHost.getBoundingClientRect().width);
    const ro = new ResizeObserver((entries) => {
      const w = Math.round(entries[0]?.contentRect.width ?? 0);
      if (w === lastW) return;
      lastW = w;
      soon();
    });
    ro.observe(widthHost);
    const mo = new MutationObserver(soon);
    mo.observe(root, { childList: true, subtree: true, characterData: true });
    return () => { ro.disconnect(); mo.disconnect(); cancelAnimationFrame(frame); };
  }, [ref]);
}

const ATX_HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const FENCE_OPEN_OUTSIDE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_OPEN_IN_LIST = /^ {0,6}(`{3,}|~{3,})(.*)$/;
const LIST_ITEM_START = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const BLOCKQUOTE_START = /^ {0,3}>/;
const INDENTED_CONTINUATION = /^(?: {2,}|\t)/;
const SOURCES_HEADING = /^\s*(?:#{1,6}\s+)?(?:\*\*|__)?(?:sources|references)(?:\*\*|__)?\s*:?\s*(?:\*\*|__)?\s*$/i;
const REF_OR_FOOTNOTE = /\[[^\]]+\]\s*\[[^\]]*\]|\[\^[\w-]{1,200}\]|^ {0,3}\[[^\]]+\]:[ \t]/m;
const HTML_BLOCK_OPEN = /^ {0,3}<([A-Za-z][\w:-]*)(?=[\s>/])/;
const VOID_HTML_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);

function countDollarPairsOutsideInlineCode(line: string, codeTickLen: number): { pairs: number; codeTickLen: number } {
  let pairs = 0;
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (codeTickLen > 0) {
      if (ch === "`") {
        let run = 1;
        while (i + run < line.length && line[i + run] === "`") run++;
        if (run === codeTickLen) codeTickLen = 0;
        i += run;
        continue;
      }
      i++;
      continue;
    }
    if (ch === "\\") { i += 2; continue; }
    if (ch === "`") {
      let run = 1;
      while (i + run < line.length && line[i + run] === "`") run++;
      codeTickLen = run;
      i += run;
      continue;
    }
    if (ch === "$" && line[i + 1] === "$") {
      pairs++;
      i += 2;
      continue;
    }
    i++;
  }
  return { pairs, codeTickLen };
}

type SettledChunk = { text: string; startsHeading: boolean };

/** Incrementally splits completed top-level markdown blocks from an active streaming tail, never splitting inside
 *  open ``` / ~~~ fences, $$ math blocks, HTML blocks, headings + their first body block, loose lists, blockquotes,
 *  reference links/footnotes, or a closing Sources: section. */
function extractSettledChunks(slice: string, cwd: string | null | undefined): { chunks: SettledChunk[]; consumed: number } {
  if (!slice.includes("\n")) return { chunks: [], consumed: 0 };
  const chunks: SettledChunk[] = [];
  let chunkStart = 0;

  let fence: { char: string; len: number } | null = null;
  let mathOpen = false;
  let codeTickLen = 0;
  let htmlTag: string | null = null;
  let htmlDepth = 0;

  let hasBlockContent = false;
  let blockStartedAsList = false;
  let blockStartedAsQuote = false;
  let lastNonBlankIsHeading = false;
  let sawBlankSinceContent = false;

  let pos = 0;
  const len = slice.length;
  while (pos < len) {
    const nl = slice.indexOf("\n", pos);
    const hasNewline = nl !== -1;
    const lineEnd = hasNewline ? nl : len;
    const line = lineEnd > pos && slice[lineEnd - 1] === "\r" ? slice.slice(pos, lineEnd - 1) : slice.slice(pos, lineEnd);
    const nextPos = hasNewline ? nl + 1 : len;

    if (fence) {
      const maxIndent = blockStartedAsList ? 6 : 3;
      let sp = 0;
      while (sp < line.length && sp <= maxIndent && line[sp] === " ") sp++;
      if (sp <= maxIndent) {
        let fc = sp;
        while (fc < line.length && line[fc] === fence.char) fc++;
        if (fc - sp >= fence.len && /^[ \t]*$/.test(line.slice(fc))) {
          fence = null;
        }
      }
      sawBlankSinceContent = false;
      lastNonBlankIsHeading = false;
      pos = nextPos;
      continue;
    }

    const trimmed = line.trim();
    if (trimmed === "") {
      codeTickLen = 0;
      if (hasBlockContent && !mathOpen && htmlDepth === 0) sawBlankSinceContent = true;
      pos = nextPos;
      continue;
    }

    if (sawBlankSinceContent && !mathOpen && htmlDepth === 0) {
      if (!hasNewline && line.length < 24) break;
      const candidateRaw = slice.slice(chunkStart, pos);
      if (REF_OR_FOOTNOTE.test(candidateRaw)) break;

      const keepGlued =
        lastNonBlankIsHeading ||
        INDENTED_CONTINUATION.test(line) ||
        (blockStartedAsList && LIST_ITEM_START.test(line)) ||
        (blockStartedAsQuote && BLOCKQUOTE_START.test(line));

      if (!keepGlued) {
        const body = candidateRaw.trimEnd();
        if (body) {
          const normalized = normalizeMath(repairFilePaths(body, cwd));
          chunks.push({
            text: normalized,
            startsHeading: ATX_HEADING.test(normalized.trimStart()),
          });
          chunkStart = pos;
          hasBlockContent = false;
          blockStartedAsList = false;
          blockStartedAsQuote = false;
          lastNonBlankIsHeading = false;
        }
      }
      sawBlankSinceContent = false;
    }

    if (!mathOpen && htmlDepth === 0 && SOURCES_HEADING.test(line)) break;

    if (!mathOpen && htmlDepth === 0) {
      const m = (blockStartedAsList ? FENCE_OPEN_IN_LIST : FENCE_OPEN_OUTSIDE).exec(line);
      if (m && (m[1][0] !== "`" || !m[2].includes("`"))) {
        fence = { char: m[1][0], len: m[1].length };
        hasBlockContent = true;
        lastNonBlankIsHeading = false;
        pos = nextPos;
        continue;
      }
    }

    if (!mathOpen) {
      if (htmlDepth === 0 && !hasBlockContent) {
        const hm = HTML_BLOCK_OPEN.exec(line);
        if (hm && !VOID_HTML_TAGS.has(hm[1].toLowerCase())) htmlTag = hm[1].toLowerCase();
      }
      if (htmlTag) {
        const safe = htmlTag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const opens = line.match(new RegExp(`<${safe}(?=[\\s>/])[^>]*>`, "gi"));
        if (opens) {
          for (const tag of opens) if (!tag.trimEnd().endsWith("/>")) htmlDepth++;
        }
        const closes = line.match(new RegExp(`</${safe}(?=[\\s>])[^>]*>`, "gi"));
        if (closes) htmlDepth = Math.max(0, htmlDepth - closes.length);
        if (htmlDepth === 0) htmlTag = null;
      }
    }

    if (htmlDepth === 0) {
      const res = countDollarPairsOutsideInlineCode(line, codeTickLen);
      codeTickLen = res.codeTickLen;
      if (res.pairs % 2 === 1) mathOpen = !mathOpen;
      if (!hasNewline && line.includes("\\[") && !line.includes("\\]")) break;
    }

    if (!hasBlockContent) {
      hasBlockContent = true;
      blockStartedAsList = LIST_ITEM_START.test(line);
      blockStartedAsQuote = BLOCKQUOTE_START.test(line);
    } else if (LIST_ITEM_START.test(line)) {
      blockStartedAsList = true;
    }
    lastNonBlankIsHeading = !mathOpen && htmlDepth === 0 && ATX_HEADING.test(line);

    pos = nextPos;
  }

  return { chunks, consumed: chunkStart };
}

const SettledMarkdownBlock = memo(function SettledMarkdownBlock({
  content,
  rehypePlugins,
  startsHeading,
}: {
  content: string;
  rehypePlugins: ComponentProps<typeof Streamdown>["rehypePlugins"];
  startsHeading?: boolean;
}) {
  return (
    <Streamdown
      className={cn(
        "size-full [&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
        startsHeading && "[.prose-reply_&]:mt-[20px]! [.prose-compact_&]:mt-[14px]!"
      )}
      plugins={streamdownPlugins}
      remarkPlugins={REMARK_PLUGINS}
      rehypePlugins={rehypePlugins}
      linkSafety={LINK_SAFETY}
      components={COMPONENTS}
      isAnimating={false}
    >
      {content}
    </Streamdown>
  );
});

export const MessageResponse = memo(
  ({ className, ...props }: MessageResponseProps) => {
    const cwd = useContext(ChatFolderContext);
    const rehypePlugins = useMemo(() => replySafety(cwd), [cwd]);
    const ref = useRef<HTMLDivElement>(null);
    useFitFigures(ref);
    const splitCache = useRef<{ settledRaw: string; chunks: SettledChunk[] } | null>(null);

    if (props.isAnimating && typeof props.children === "string") {
      const raw = props.children;
      let cur = splitCache.current;
      if (!cur || !raw.startsWith(cur.settledRaw)) {
        cur = { settledRaw: "", chunks: [] };
      }
      const { chunks: added, consumed } = extractSettledChunks(raw.slice(cur.settledRaw.length), cwd);
      if (consumed > 0) {
        cur = {
          settledRaw: raw.slice(0, cur.settledRaw.length + consumed),
          chunks: [...cur.chunks, ...added],
        };
      }
      splitCache.current = cur;

      if (cur.chunks.length > 0) {
        const { children: _children, isAnimating, ...rest } = props;
        const tailText = normalizeMath(repairFilePaths(raw.slice(cur.settledRaw.length), cwd));
        const tailSplit = splitSources(tailText);
        const tailBody = tailSplit ? tailSplit.body : tailText;
        const tailHasContent = tailBody.trim().length > 0;
        const tailStartsHeading = tailHasContent && ATX_HEADING.test(tailBody.trimStart());
        return (
          <div ref={ref} className="contents" data-chat-cwd={cwd ?? undefined}>
            <div className={cn("size-full space-y-4 whitespace-normal [&>*:first-child]:mt-0 [&>*:last-child]:mb-0", className)}>
              {cur.chunks.map((chunk, i) => (
                <SettledMarkdownBlock
                  key={i}
                  content={chunk.text}
                  rehypePlugins={rehypePlugins}
                  startsHeading={i > 0 && chunk.startsHeading}
                />
              ))}
              {tailHasContent && (
                <Streamdown
                  className={cn(
                    "size-full [&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
                    tailStartsHeading && "[.prose-reply_&]:mt-[20px]! [.prose-compact_&]:mt-[14px]!"
                  )}
                  plugins={streamdownPlugins}
                  remarkPlugins={REMARK_PLUGINS}
                  rehypePlugins={rehypePlugins}
                  linkSafety={LINK_SAFETY}
                  components={COMPONENTS}
                  isAnimating={isAnimating}
                  {...rest}
                >
                  {tailBody}
                </Streamdown>
              )}
            </div>
            {tailSplit && (
              <ReplySources
                items={tailSplit.items}
                render={(md) => (
                  <Streamdown className="[&>*:first-child]:mt-0 [&>*:last-child]:mb-0" linkSafety={LINK_SAFETY} rehypePlugins={rehypePlugins} components={SOURCE_COMPONENTS}>
                    {md}
                  </Streamdown>
                )}
              />
            )}
          </div>
        );
      }
    } else {
      splitCache.current = null;
    }

    // A closing "Sources:" list folds to its first few links (reply-sources.tsx).
    // \( … \) and \[ … \] become dollar math the plugin can draw (math-delimiters.ts).
    const text = typeof props.children === "string" ? normalizeMath(repairFilePaths(props.children, cwd)) : null;
    const split = text !== null ? splitSources(text) : null;
    return (
      <div ref={ref} className="contents" data-chat-cwd={cwd ?? undefined}>
        <Streamdown
          className={cn(
            "size-full [&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
            className
          )}
          plugins={streamdownPlugins}
          remarkPlugins={REMARK_PLUGINS}
          rehypePlugins={rehypePlugins}
          linkSafety={LINK_SAFETY}
          components={COMPONENTS}
          {...props}
          {...(text !== null && { children: split ? split.body : text })}
        />
        {split && (
          <ReplySources
            items={split.items}
            render={(md) => (
              <Streamdown className="[&>*:first-child]:mt-0 [&>*:last-child]:mb-0" linkSafety={LINK_SAFETY} rehypePlugins={rehypePlugins} components={SOURCE_COMPONENTS}>
                {md}
              </Streamdown>
            )}
          />
        )}
      </div>
    );
  },
  (prevProps, nextProps) =>
    prevProps.children === nextProps.children &&
    nextProps.isAnimating === prevProps.isAnimating &&
    prevProps.className === nextProps.className
);

MessageResponse.displayName = "MessageResponse";

export type MessageToolbarProps = ComponentProps<"div">;

export const MessageToolbar = ({
  className,
  children,
  ...props
}: MessageToolbarProps) => (
  <div
    className={cn(
      "mt-4 flex w-full items-center justify-between gap-4",
      className
    )}
    {...props}
  >
    {children}
  </div>
);
