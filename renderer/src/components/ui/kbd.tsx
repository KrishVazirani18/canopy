import * as React from "react"
import { cn } from "@/lib/utils"
import { shortcut } from "@/lib/platform"

/** Keyboard shortcut glyphs (⌘N, ⇧⇥, Esc). Styled by `.kbd` in index.css. Written the Mac way; on Windows a shortcut
 *  given as text reads the Windows way (Ctrl+N, Shift+Tab) through lib/platform.ts. */
export function Kbd({ className, children, ...props }: React.ComponentProps<"kbd">) {
  return <kbd data-slot="kbd" className={cn("kbd", className)} {...props}>{typeof children === "string" ? shortcut(children) : children}</kbd>
}
