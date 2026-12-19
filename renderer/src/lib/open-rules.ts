// Opening a chat on the main screen: the rule for an open that fails (App.tsx openSession is the part that does it).
//
// The chat you were in stays on screen while a saved chat opens, until the new one is ready. An open that fails in
// that time (its folder is gone, its tool is missing, a move was refused) changes nothing: the chat you were in stays,
// the reason is said once, and what you send next still goes to that chat, the one in front of you. An open that
// had already taken the screen (a new chat shows its empty screen at once; a slow one shows it loading) says what went
// wrong there instead, and nothing typed into it is sent anywhere.
//
// Nothing here reads the window, so a plain node test runs this file as it is (src/core/test/unit/open-rules.test.mjs).

/** The open that is on screen now, as App.tsx keeps it: `failed` when it never opened. */
export type ShownOpen = { failed: boolean } | null;

/**
 * Whether a failed open leaves the chat that was on screen there.
 * `entered`: this open had taken the screen already. `switched`: it was a move to another maker (refused, the chat
 * started working meanwhile). `shown`: the open on screen. `opening`: the screen belongs to an open still under way
 * (an earlier click that this one replaced): there is no chat to go back to.
 */
export function failedOpenStays({ entered, switched, shown, opening }: { entered: boolean; switched: boolean; shown: ShownOpen; opening: boolean }): boolean {
  if (entered || opening) return false;
  return switched || (!!shown && !shown.failed);
}
