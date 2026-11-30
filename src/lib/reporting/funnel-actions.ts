"use server";

import { revalidatePath } from "next/cache";

import { requireReportUser } from "@/lib/auth/report";
import { createClient } from "@/lib/supabase/server";
import { getWorkspace } from "./queries.ts";
import { canEdit } from "./access.ts";

/**
 * A funnel itself: created, renamed, retired.
 *
 * **Its figures and its price are not here any more** (30 November).
 * A funnel is now an ordered list of steps, and a step is what carries
 * a count and a price — so entering a month, building the list and
 * capturing a price all moved to `funnel-step-actions.ts`. What is left
 * is the funnel as a thing: its name, and which offer it mainly sells.
 *
 * `linked_offer_id` survives the rebuild as a label rather than as
 * arithmetic. It used to BE the price — revenue was purchases × the
 * linked offer's price — and now each paid step carries its own, which
 * is the whole point of a funnel that sells a £27 workbook, a £12 bump
 * and a £150 audit. The link stays because "which offer is this funnel
 * for" is still worth recording and still names the Sale step when a
 * funnel is first built.
 */

export type FunnelState = { error?: string; notice?: string } | null;

async function editableWorkspace(workspaceId: string) {
  const reportUser = await requireReportUser();
  const workspace = await getWorkspace(workspaceId);
  if (!workspace) return { error: "You don't have access to that client." } as const;

  const grant = reportUser.grants.find((g) => g.workspace_id === workspaceId);
  const mayEdit = canEdit({
    role: grant?.role ?? null,
    kind: workspace.kind,
    isAdmin: reportUser.isAdmin,
  });

  if (!mayEdit) {
    return { error: "Your report is filled in by your Allegro team." } as const;
  }
  return { reportUser, workspace } as const;
}

/** Create a funnel, or change its setup. */
export async function saveFunnel(
  _prev: FunnelState,
  formData: FormData,
): Promise<FunnelState> {
  const workspaceId = String(formData.get("workspace_id") ?? "");
  const access = await editableWorkspace(workspaceId);
  if ("error" in access) return access;

  const id = String(formData.get("funnel_id") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const linkedOfferRaw = String(formData.get("linked_offer_id") ?? "").trim();
  const linkedOfferId = linkedOfferRaw === "" ? null : linkedOfferRaw;
  if (!name) return { error: "A funnel needs a name." };

  const supabase = await createClient();

  if (linkedOfferId) {
    const { data: offer } = await supabase
      .from("report_entities")
      .select("id")
      .eq("id", linkedOfferId)
      .eq("workspace_id", workspaceId)
      .eq("entity_type", "offer")
      .maybeSingle<{ id: string }>();
    if (!offer) return { error: "That offer is not one of this client's." };
  }

  const fields = {
    workspace_id: workspaceId,
    entity_type: "funnel" as const,
    name,
    linked_offer_id: linkedOfferId,
  };

  const { error } = id
    ? await supabase.from("report_entities").update(fields).eq("id", id)
    : await supabase.from("report_entities").insert(fields);

  if (error) {
    if (/duplicate key|unique/i.test(error.message)) {
      return { error: `There is already a funnel called "${name}".` };
    }
    return { error: `Couldn't save the funnel: ${error.message}` };
  }

  /**
   * **Changing the offer no longer moves a price** (30 November).
   *
   * It used to: revenue was purchases × the linked offer's price, so
   * pointing a funnel at a different offer had to take the new price —
   * rule 5 of `funnel-price.ts`. A paid step now carries its own price,
   * which is the point of a funnel that sells a £27 workbook, a £12
   * bump and a £150 audit at once, so the link is a label and changing
   * it changes nothing anybody has been shown. A step's price is
   * corrected on the step, where it is.
   */
  revalidatePath("/reporting", "layout");
  return { notice: `${name} ${id ? "updated" : "added"}.` };
}

/** Retire a funnel. `active = false`, never a delete (rule 7). */
export async function retireFunnel(
  _prev: FunnelState,
  formData: FormData,
): Promise<FunnelState> {
  const workspaceId = String(formData.get("workspace_id") ?? "");
  const access = await editableWorkspace(workspaceId);
  if ("error" in access) return access;

  const id = String(formData.get("funnel_id") ?? "").trim();
  if (!id) return { error: "Which funnel?" };

  const supabase = await createClient();
  const restore = String(formData.get("restore") ?? "") === "1";
  const { error } = await supabase
    .from("report_entities")
    .update({ active: restore })
    .eq("id", id)
    .eq("workspace_id", workspaceId);

  if (error) return { error: `Couldn't update the funnel: ${error.message}` };

  revalidatePath("/reporting", "layout");
  return { notice: restore ? "Back in use." : "Retired. Its past months are untouched." };
}
