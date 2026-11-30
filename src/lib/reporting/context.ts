import "server-only";

import { redirect } from "next/navigation";

import { requireReportUser, type ReportUser } from "@/lib/auth/report";
import { createClient } from "@/lib/supabase/server";
import { getPublishedMonths, getWorkspace, type ReportWorkspace } from "./queries.ts";
import { resolveMonth, type MonthView } from "./months.ts";
import { canEdit, canPublish } from "./access.ts";
import { PREVIEW_ON, PREVIEW_PARAM, previewing, previewName, previewNote } from "./preview.ts";

/**
 * Which business, which month, and what this person may do — resolved once.
 *
 * §13 asks for shared helpers defined once and never guessed at. Every
 * reporting page needs the same four answers, and working them out per page
 * is how one screen ends up letting a retainer client edit because its author
 * wrote the rule slightly differently.
 *
 * On `canEdit` being decided here as well as in the database: §13 asks for
 * security in both RLS and code, never RLS alone. This is the code half. The
 * database is the half that holds when this one is wrong.
 */

export interface ReportContext {
  reportUser: ReportUser;
  workspace: ReportWorkspace;
  month: MonthView;
  /** May change figures: a team member, or a self-serve client's own. */
  canEdit: boolean;
  /** Publishing is Nina's alone (30 Sep 2026). */
  canPublish: boolean;
  /**
   * Whether the month on screen is readable by this viewer.
   *
   * Always true for an editor and for a self-serve workspace. False only
   * when a retainer client has reached an unpublished month by URL — the
   * dropdown and arrows never offer them one.
   */
  monthPublished: boolean;
  /** Draft/Published is the team's business; a client is not shown it. */
  showDraftState: boolean;
  /** Draws the business picker. Never for someone with one business. */
  showWorkspacePicker: boolean;
  /** Everything this login may open, which RLS has already filtered. */
  choices: { id: string; business_name: string }[];
  /**
   * Nina reading this with the client's rules on (`?preview=1`).
   *
   * Null in every ordinary request, which is why no screen has to know
   * about it: the four flags above have already been answered as the
   * client would get them, and a page that asks `ctx.canEdit` is
   * asking the right question either way. The pages read this to draw
   * the banner and the way out, and `replies.tsx` reads it to show the
   * client's reply box without a working send.
   *
   * See `preview.ts` for why this is not a session.
   */
  previewAs: { name: string; note: string | null } | null;
  /**
   * The social platform `?platform=` asked for, unresolved.
   *
   * Not looked up here: every page that cares already loads the month's
   * entities, and a round trip on Financials to answer a question only
   * Social Media asks would be a round trip on every screen.
   * `choosePlatform()` turns this into a row, and an id that is not
   * theirs falls back to the main platform rather than erroring.
   */
  platformRequested: string | null;
}

/**
 * Every workspace this login can read.
 *
 * RLS decides the list, so it is already only theirs: a retainer client gets
 * their own, Elize gets the ones she is assigned to, Nina gets all of them.
 * That is why showing a picker from this list cannot leak the existence of
 * another client — there is nothing in it that is not already theirs.
 */
export async function getVisibleWorkspaces(): Promise<
  { id: string; business_name: string }[]
> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("report_workspaces")
    .select("id, business_name")
    .order("business_name")
    .returns<{ id: string; business_name: string }[]>();

  return data ?? [];
}

/**
 * Resolve the page's context, or send the person somewhere that makes sense.
 *
 * Redirects rather than throwing: an out-of-range month or a workspace this
 * login cannot see should land on a real screen, not an error page that
 * confirms the other workspace exists.
 */
export async function resolveReportContext(
  searchParams: {
    workspace?: string;
    month?: string;
    platform?: string;
    /** `?preview=1` — admin only, and only on a client's workspace. */
    preview?: string;
  },
  today = new Date().toISOString().slice(0, 10),
): Promise<ReportContext> {
  const reportUser = await requireReportUser();
  const choices = await getVisibleWorkspaces();

  if (choices.length === 0) {
    // An admin who has not set up any client yet. Nothing to show, and
    // /no-access explains itself better than an empty report would.
    redirect("/no-access");
  }

  const asked = searchParams.workspace;
  // An id they cannot see falls back to their first rather than 404ing —
  // §13: never confirm that another client exists.
  const chosen = (asked && choices.find((c) => c.id === asked)?.id) ?? choices[0].id;

  const workspace = await getWorkspace(chosen);
  if (!workspace) redirect("/no-access");

  const grant = reportUser.grants.find((g) => g.workspace_id === workspace.id);

  const access = {
    role: grant?.role ?? null,
    kind: workspace.kind,
    isAdmin: reportUser.isAdmin,
  };

  // **Resolved before `canEdit`, because it is what decides it.** Nina's
  // ask of 30 November: see the report with the client's rules on. Every
  // flag below is then computed from an answer of false, so the entry
  // links, the publish controls, the draft badge and the unpublished
  // months all go without a single screen learning the word "preview".
  const preview = previewing({
    isAdmin: reportUser.isAdmin,
    kind: workspace.kind,
    asked: searchParams.preview,
  });

  const mayEdit = preview ? false : canEdit(access);

  // A retainer client is offered their published months and no others. An
  // editor sees every month, because drafts are what they are working on,
  // and a self-serve workspace has no draft state at all (§8).
  const restricted = !mayEdit && workspace.kind === "retainer";
  const allowed = restricted ? await getPublishedMonths(workspace.id) : undefined;

  const month = resolveMonth(searchParams.month, today, workspace.first_month, allowed);

  return {
    reportUser,
    workspace,
    month,
    canEdit: mayEdit,
    canPublish: preview ? false : canPublish(access),
    monthPublished: !restricted || (allowed ?? []).includes(month.month),
    showDraftState: mayEdit,
    // **Never in a preview**, however many businesses she can open.
    // §13: a client user must not see a client switcher or any sign
    // that other clients exist — so a preview that carried hers would
    // be showing her the one thing the rule exists to prevent. The
    // workspace is still on every link; see `reportHref`.
    showWorkspacePicker: preview ? false : choices.length > 1,
    choices,
    previewAs: preview
      ? {
          name: previewName({
            clientName: await clientDisplayName(workspace.id),
            pendingName: workspace.pending_client_name,
            businessName: workspace.business_name,
          }),
          note: previewNote(workspace.kind),
        }
      : null,
    platformRequested: searchParams.platform ?? null,
  };
}

/**
 * The name of the person who reads this report, or null if nobody does yet.
 *
 * Only asked while previewing, so an ordinary request pays nothing for it.
 * `report_access.display_name` rather than `auth.users`: those rows are not
 * readable under RLS, which is the reason that column exists at all.
 *
 * A revoked grant is excluded. A client whose access was ended is the
 * record of somebody who used to read it, and naming them on a banner
 * about what a current client sees would be the wrong name.
 */
async function clientDisplayName(workspaceId: string): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("report_access")
    .select("display_name")
    .eq("workspace_id", workspaceId)
    .eq("role", "client")
    .is("revoked_at", null)
    .order("created_at")
    .limit(1)
    .returns<{ display_name: string }[]>();

  return data?.[0]?.display_name ?? null;
}

/**
 * The four things the context reads out of a page's `searchParams`.
 *
 * Written once because it had been written thirteen times — once per
 * route, each one a `typeof x === "string" ? x : undefined` ladder — and
 * `?preview=1` had to be added to every one of them. The next parameter
 * should not be a thirteen-file change, and a route that forgets one is
 * a route where a feature silently does nothing (which is how this
 * codebase lost a day to a missing publication entry).
 *
 * Next hands a repeated query parameter as an array. There is no screen
 * where `?month=a&month=b` means anything, so a repeat is treated as
 * absent rather than as the first of them — "ambiguous" and "not asked"
 * lead to the same fallback and it is the harmless one.
 */
export function reportSearch(
  search: Record<string, string | string[] | undefined>,
): { workspace?: string; month?: string; platform?: string; preview?: string } {
  const one = (key: string): string | undefined => {
    const value = search[key];
    return typeof value === "string" ? value : undefined;
  };

  return {
    workspace: one("workspace"),
    month: one("month"),
    platform: one("platform"),
    preview: one("preview"),
  };
}

/** Keeps `?workspace=` and `?month=` on every link without retyping them. */
export function reportHref(
  path: string,
  ctx: Pick<ReportContext, "workspace" | "month"> & {
    showWorkspacePicker?: boolean;
    previewAs?: ReportContext["previewAs"];
  },
  overrides: {
    month?: string;
    workspace?: string;
    platform?: string | null;
    /** `false` builds the way out of a preview; omitted carries it. */
    preview?: boolean;
  } = {},
): string {
  const params = new URLSearchParams();
  // Only carried when there is a choice to preserve — a client with one
  // business gets clean URLs with nothing in them to fiddle with.
  //
  // **Or when previewing**, which is the one state where those two
  // things come apart: the picker is hidden because the client has no
  // such control, but Nina can open several businesses, so a link
  // without the id would land her on whichever is first — somebody
  // else's report, under a banner naming this client.
  const workspace =
    overrides.workspace ??
    (ctx.showWorkspacePicker || ctx.previewAs != null ? ctx.workspace.id : null);
  if (workspace) params.set("workspace", workspace);

  const month = overrides.month ?? ctx.month.month;
  params.set("month", month.slice(0, 7));

  // Only Social Media's two screens pass one, and only when the client
  // has more than one platform — so every other URL stays as it was.
  if (overrides.platform) params.set("platform", overrides.platform);

  // **Carried by every link, because this is the only place links are
  // built.** A preview you fall out of by clicking a tab is not a
  // preview of anything — and `?preview=1` surviving one hop and not
  // the next would be the kind of half-state that reads as a bug in the
  // page you landed on. `preview: false` is the way out, and the banner
  // is the only caller that passes it.
  // `!= null` on purpose: most callers pass the whole context, but a few
  // pass a hand-built `{ workspace, month }` that has no such field, and
  // "nobody told me" means the same thing here as "not previewing".
  const preview = overrides.preview ?? ctx.previewAs != null;
  if (preview) params.set(PREVIEW_PARAM, PREVIEW_ON);

  const query = params.toString();
  return query ? `${path}?${query}` : path;
}
