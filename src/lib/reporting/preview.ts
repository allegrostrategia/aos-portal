import type { WorkspaceKind } from "./access.ts";

/**
 * "Preview as client" — Nina reading a report with the client's rules on.
 *
 * Her ask of 30 November: see it exactly as they see it *before* inviting
 * them, because the thing she is checking is whether it is worth sending.
 * Until now the only way to know was to be them, which means a login that
 * is theirs, and this project does not hand anybody somebody else's
 * session.
 *
 * **It is not a session and it is not an impersonation.** Nothing here
 * swaps the signed-in user, mints a token, or touches a cookie. It is
 * Nina's own session with four answers changed on the way out of
 * `resolveReportContext`:
 *
 *   · `canEdit` false, so every entry link, save control, target screen
 *     and "Still to fill in" goes — each of those already asks that
 *     question and nothing else had to be taught the word "preview".
 *   · `canPublish` false, so the publish and take-back controls go.
 *   · `showDraftState` false, so the DRAFT badge goes.
 *   · the month list narrows to what the client may read, so an
 *     unpublished month is absent from the picker and draws the holding
 *     card if she reaches it by URL.
 *
 * Which means the read-only promise is not a promise this module keeps —
 * it is the consequence of there being no control on the page to press.
 * The server actions are the other half, and they are unchanged: they ask
 * the real grant, so a preview that somehow posted something would be
 * refused by the same rule that refuses it today. `addClientReply` is the
 * one that needed tightening, because preview is the first state in which
 * an admin is shown a client's reply box at all.
 *
 * **Why a URL parameter rather than a mode she switches into.** A mode is
 * a thing you can forget you are in; a parameter is visible in the
 * address bar, dies with the tab, and cannot be carried into a write by
 * accident. It also means the PDF is previewable for free — the same
 * parameter on `/reporting/print` — and that a link she pastes to herself
 * opens the same thing twice.
 */

/** What the URL carries when she is previewing. `?preview=1`. */
export const PREVIEW_PARAM = "preview";
export const PREVIEW_ON = "1";

/**
 * Is this request a preview?
 *
 * **Admins only, and never a member's workspace.** An aOS member is not a
 * client Allegro prepares a report for — they enter their own figures and
 * choose their own sections — so "as the client sees it" has no second
 * person in it. Previewing one would show Nina a screen with the member's
 * own entry controls stripped out, which is not what the member sees, and
 * a preview that lies is worse than no preview.
 *
 * A team member is not offered it either. Elize already reads every
 * client's report; what she cannot do is publish, and preview is Nina's
 * check before she does.
 */
export function previewing({
  isAdmin,
  kind,
  asked,
}: {
  isAdmin: boolean;
  kind: WorkspaceKind;
  /** `searchParams.preview`, whatever was in the URL. */
  asked: string | null | undefined;
}): boolean {
  if (asked !== PREVIEW_ON) return false;
  if (!isAdmin) return false;
  return kind !== "aos_member";
}

/**
 * Whose report this is, for the banner.
 *
 * In the order Nina would say it: the person who reads it, then the
 * person who is about to, then the business. The middle one is the case
 * her ask names — "before inviting them" — and a client with no login
 * yet has no grant and therefore no display name, only the pending
 * contact the invitation will go to.
 *
 * Never falls through to an empty string: a banner that says "Previewing
 * as ." is worse than one that names the business.
 */
export function previewName({
  clientName,
  pendingName,
  businessName,
}: {
  clientName: string | null;
  pendingName: string | null;
  businessName: string;
}): string {
  return trimmed(clientName) ?? trimmed(pendingName) ?? businessName;
}

function trimmed(value: string | null): string | null {
  const text = (value ?? "").trim();
  return text === "" ? null : text;
}

/**
 * What the banner says, and the one thing a self-serve client's preview
 * has to admit.
 *
 * A Chiarezza attendee enters their own figures, so their real screens
 * carry entry controls that a read-only preview cannot show. Saying so
 * on the banner is the difference between a preview and a
 * misrepresentation — without it Nina would reasonably conclude the
 * attendee has no way to fill anything in.
 */
export function previewNote(kind: WorkspaceKind): string | null {
  if (kind === "retainer") return null;
  return "They also have their own entry screens, which a read-only preview can't show.";
}
