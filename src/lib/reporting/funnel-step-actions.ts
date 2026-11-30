"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireReportUser } from "@/lib/auth/report";
import { createClient } from "@/lib/supabase/server";
import { canEdit } from "./access.ts";
import { fromInputValue } from "./format.ts";
import { decidePrice } from "./funnel-price.ts";
import { STEP_TYPES, stepIsPaid, type FunnelStepType } from "./funnel-steps.ts";
import { firstOfMonth } from "./months.ts";
import { isInternalReportPath } from "./paths.ts";
import { getWorkspace } from "./queries.ts";

/**
 * Building a funnel, and filling one in (Dom, 30 November).
 *
 * A funnel is now an ordered list of steps rather than a fixed shape, so
 * there are two jobs here: changing the list, and entering a month
 * against it.
 *
 * **The price rule is the one funnels already had** (6 October), moved
 * one level down. Revenue is count × price, so reading the price as it
 * stands now would rewrite a month the client was sent — the step's
 * price is captured on the first save of that month, later saves leave
 * it alone, and a published month never changes it. `decidePrice` is
 * that rule, unchanged and still tested on its own; this file does as it
 * is told.
 */

export type StepState = { error?: string; notice?: string } | null;

const STEP_COUNT = "funnels_step_count";
const STEP_PRICE = "funnels_step_price_at_month";
/** `c:<step uuid>` — one count per step, all in one save. */
const COUNT_FIELD = /^c:([0-9a-f-]{36})$/;

async function editable(workspaceId: string) {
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

type Supabase = Awaited<ReturnType<typeof createClient>>;

async function isPublished(supabase: Supabase, workspaceId: string, month: string) {
  const { data } = await supabase
    .from("report_periods")
    .select("published_at")
    .eq("workspace_id", workspaceId)
    .eq("month", month)
    .maybeSingle<{ published_at: string | null }>();
  return Boolean(data?.published_at);
}

/** The funnel this step is being put in, if it is really this client's. */
async function funnelOf(supabase: Supabase, workspaceId: string, funnelId: string) {
  const { data } = await supabase
    .from("report_entities")
    .select("id")
    .eq("id", funnelId)
    .eq("workspace_id", workspaceId)
    .eq("entity_type", "funnel")
    .maybeSingle<{ id: string }>();
  return data?.id ?? null;
}

function readType(raw: FormDataEntryValue | null): FunnelStepType | null {
  const value = String(raw ?? "");
  return (STEP_TYPES as readonly string[]).includes(value)
    ? (value as FunnelStepType)
    : null;
}

/**
 * Add a step, or change one.
 *
 * A new step goes on the end. Nobody has asked for "insert above", and
 * the reorder buttons do the same job with one more click — whereas a
 * position field on the add form is a number somebody has to get right
 * before they have seen the list.
 */
export async function saveFunnelStep(
  _prev: StepState,
  formData: FormData,
): Promise<StepState> {
  const workspaceId = String(formData.get("workspace_id") ?? "");
  const access = await editable(workspaceId);
  if ("error" in access) return access;

  const funnelId = String(formData.get("funnel_id") ?? "").trim();
  const stepId = String(formData.get("step_id") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const stepType = readType(formData.get("step_type"));

  if (!funnelId) return { error: "Which funnel?" };
  if (!name) return { error: "A step needs a name — &ldquo;Freebie page&rdquo;, &ldquo;£27 workbook&rdquo;." };
  if (!stepType) return { error: "Pick what kind of step this is." };

  const supabase = await createClient();
  if (!(await funnelOf(supabase, workspaceId, funnelId))) {
    return { error: "That funnel is not one of this client's." };
  }

  /**
   * **A price only where somebody pays**, and cleared where they do not.
   *
   * Changing a step from "Upsell" to "Other" has to take the price with
   * it, or the step stops producing revenue while still carrying the
   * number that produced it — which is the state somebody would later
   * find and reasonably call a bug.
   */
  const price = stepIsPaid(stepType) ? fromInputValue(String(formData.get("price") ?? "")) : null;
  if (price !== null && price < 0) return { error: "A price cannot be negative." };

  const fields = {
    workspace_id: workspaceId,
    entity_type: "funnel_step" as const,
    parent_entity_id: funnelId,
    name,
    step_type: stepType,
    price,
  };

  let error;
  if (stepId) {
    ({ error } = await supabase
      .from("report_entities")
      .update(fields)
      .eq("id", stepId)
      .eq("workspace_id", workspaceId)
      .eq("entity_type", "funnel_step"));
  } else {
    // On the end of the list. Read then write rather than a trigger: the
    // only writer is this action, and a trigger would also have to decide
    // what happens when somebody reorders.
    const { data: last } = await supabase
      .from("report_entities")
      .select("sort_order")
      .eq("parent_entity_id", funnelId)
      .order("sort_order", { ascending: false })
      .limit(1)
      .returns<{ sort_order: number }[]>();

    ({ error } = await supabase
      .from("report_entities")
      .insert({ ...fields, sort_order: (last?.[0]?.sort_order ?? 0) + 1 }));
  }

  if (error) {
    if (/duplicate key|unique/i.test(error.message)) {
      return { error: `This funnel already has a step called “${name}”.` };
    }
    return { error: `Couldn't save the step: ${error.message}` };
  }

  revalidatePath("/reporting", "layout");
  return { notice: `${name} ${stepId ? "updated" : "added"}.` };
}

/**
 * Take a step out of the funnel, or put it back.
 *
 * `active = false`, never a delete (rule 7). Its past months keep their
 * figures and go on being drawn on those months — see `funnelRowsFrom`,
 * which draws a step that has a count whether or not it is still in use.
 */
export async function removeFunnelStep(
  _prev: StepState,
  formData: FormData,
): Promise<StepState> {
  const workspaceId = String(formData.get("workspace_id") ?? "");
  const access = await editable(workspaceId);
  if ("error" in access) return access;

  const stepId = String(formData.get("step_id") ?? "").trim();
  if (!stepId) return { error: "Which step?" };
  const restore = String(formData.get("restore") ?? "") === "1";

  const supabase = await createClient();
  const { error } = await supabase
    .from("report_entities")
    .update({ active: restore })
    .eq("id", stepId)
    .eq("workspace_id", workspaceId)
    .eq("entity_type", "funnel_step");

  if (error) return { error: `Couldn't update the step: ${error.message}` };

  revalidatePath("/reporting", "layout");
  return {
    notice: restore
      ? "Back in the funnel."
      : "Taken out. The months it already has are untouched.",
  };
}

/**
 * Move a step up or down.
 *
 * **It swaps two rows rather than renumbering the list**, which matters
 * because the order is what every rate is measured against: a renumber
 * that half-applied would leave two steps claiming the same place and
 * the page would order them by name. Two rows, two writes, and the
 * second one's failure is reported rather than swallowed.
 */
export async function moveFunnelStep(
  _prev: StepState,
  formData: FormData,
): Promise<StepState> {
  const workspaceId = String(formData.get("workspace_id") ?? "");
  const access = await editable(workspaceId);
  if ("error" in access) return access;

  const stepId = String(formData.get("step_id") ?? "").trim();
  const direction = String(formData.get("direction") ?? "");
  if (!stepId || (direction !== "up" && direction !== "down")) {
    return { error: "That was missing something. Reload and try again." };
  }

  const supabase = await createClient();
  const { data: step } = await supabase
    .from("report_entities")
    .select("id, parent_entity_id, sort_order, name")
    .eq("id", stepId)
    .eq("workspace_id", workspaceId)
    .eq("entity_type", "funnel_step")
    .maybeSingle<{ id: string; parent_entity_id: string; sort_order: number; name: string }>();

  if (!step) return { error: "That step is not one of this client's." };

  const { data: siblings } = await supabase
    .from("report_entities")
    .select("id, sort_order")
    .eq("parent_entity_id", step.parent_entity_id)
    .eq("active", true)
    .order("sort_order")
    .returns<{ id: string; sort_order: number }[]>();

  const order = siblings ?? [];
  const index = order.findIndex((row) => row.id === stepId);
  const swapWith = order[direction === "up" ? index - 1 : index + 1];
  if (index === -1 || !swapWith) {
    return { error: `${step.name} is already ${direction === "up" ? "first" : "last"}.` };
  }

  const mine = order[index];
  const first = await supabase
    .from("report_entities")
    .update({ sort_order: swapWith.sort_order })
    .eq("id", mine.id);
  if (first.error) return { error: `Couldn't move it: ${first.error.message}` };

  const second = await supabase
    .from("report_entities")
    .update({ sort_order: mine.sort_order })
    .eq("id", swapWith.id);
  if (second.error) {
    return {
      error:
        `Moved ${step.name} but not the step it swapped with: ${second.error.message}. ` +
        `Reload and check the order before entering figures.`,
    };
  }

  revalidatePath("/reporting", "layout");
  return { notice: `${step.name} moved ${direction}.` };
}

/**
 * This month's count for every step of every funnel, in one save.
 *
 * One form and one action, as the old funnels screen had: a client with
 * twelve funnels should press save once, not twelve times.
 */
export async function saveFunnelStepMonth(
  _prev: StepState,
  formData: FormData,
): Promise<StepState> {
  const workspaceId = String(formData.get("workspace_id") ?? "");
  const access = await editable(workspaceId);
  if ("error" in access) return access;

  const month = firstOfMonth(String(formData.get("month") ?? ""));
  if (!month) return { error: "Which month?" };

  const supabase = await createClient();

  // Every step this client has, with its price — one read, so a form
  // naming a step that is not theirs is simply not in the map.
  const { data: steps } = await supabase
    .from("report_entities")
    .select("id, price, step_type")
    .eq("workspace_id", workspaceId)
    .eq("entity_type", "funnel_step")
    .returns<{ id: string; price: number | null; step_type: FunnelStepType }[]>();

  const known = new Map((steps ?? []).map((step) => [step.id, step]));

  const submitted: { stepId: string; value: number | null }[] = [];
  for (const [field, raw] of formData.entries()) {
    if (typeof raw !== "string") continue;
    const match = COUNT_FIELD.exec(field);
    if (!match || !known.has(match[1])) continue;
    submitted.push({ stepId: match[1], value: fromInputValue(raw) });
  }

  if (submitted.length === 0) return { error: "Nothing to save." };

  const { error: periodError } = await supabase
    .from("report_periods")
    .upsert({ workspace_id: workspaceId, month }, {
      onConflict: "workspace_id,month",
      ignoreDuplicates: true,
    });
  if (periodError) return { error: `Couldn't open the month: ${periodError.message}` };

  const { data: existingRows, error: readError } = await supabase
    .from("report_values")
    .select("id, metric_key, entity_id")
    .eq("workspace_id", workspaceId)
    .eq("month", month)
    .in("metric_key", [STEP_COUNT, STEP_PRICE])
    .returns<{ id: string; metric_key: string; entity_id: string | null }[]>();

  if (readError) return { error: `Couldn't read this month: ${readError.message}` };

  const existing = new Map(
    (existingRows ?? []).map((row) => [`${row.metric_key}|${row.entity_id}`, row.id]),
  );

  for (const { stepId, value } of submitted) {
    const id = existing.get(`${STEP_COUNT}|${stepId}`);
    const { error } = id
      ? await supabase.from("report_values").update({ value }).eq("id", id)
      : await supabase.from("report_values").insert({
          workspace_id: workspaceId,
          month,
          metric_key: STEP_COUNT,
          entity_id: stepId,
          value,
          entered_by: access.reportUser.id,
        });

    if (error) return { error: `Couldn't save the figures: ${error.message}` };
  }

  // The price rule, per paid step touched. Published months are refused
  // inside `decidePrice`, so a re-save in December cannot move what
  // October was sent with.
  const published = await isPublished(supabase, workspaceId, month);
  let captured = 0;

  for (const { stepId } of submitted) {
    const step = known.get(stepId);
    if (!step || !stepIsPaid(step.step_type)) continue;

    const rowId = existing.get(`${STEP_PRICE}|${stepId}`);
    const { data: stored } = rowId
      ? await supabase
          .from("report_values")
          .select("value")
          .eq("id", rowId)
          .maybeSingle<{ value: number | null }>()
      : { data: null };

    const decision = decidePrice({
      stored: stored?.value ?? null,
      published,
      offerPrice: step.price,
      reason: "save",
    });
    if (decision.action === "keep") continue;

    const { error } = rowId
      ? await supabase.from("report_values").update({ value: decision.price }).eq("id", rowId)
      : await supabase.from("report_values").insert({
          workspace_id: workspaceId,
          month,
          metric_key: STEP_PRICE,
          entity_id: stepId,
          value: decision.price,
          entered_by: access.reportUser.id,
        });

    if (error) return { error: `Saved the figures, but not the price: ${error.message}` };
    captured += 1;
  }

  revalidatePath("/reporting", "layout");

  const next = String(formData.get("next") ?? "");
  if (next && isInternalReportPath(next)) {
    redirect(next);
  }

  return {
    notice: captured
      ? `Saved. ${captured === 1 ? "One price was" : `${captured} prices were`} captured for this month.`
      : "Saved. Funnels is up to date for this month.",
  };
}

/**
 * Take a paid step's current price for this month.
 *
 * The route for a correction, and deliberately a button rather than
 * something that happens on its own — the same shape the funnel price
 * has had since 6 October. Refused on a published month by
 * `decidePrice`, not by this.
 */
export async function useCurrentStepPrice(
  _prev: StepState,
  formData: FormData,
): Promise<StepState> {
  const workspaceId = String(formData.get("workspace_id") ?? "");
  const access = await editable(workspaceId);
  if ("error" in access) return access;

  const month = firstOfMonth(String(formData.get("month") ?? ""));
  const stepId = String(formData.get("step_id") ?? "").trim();
  if (!month || !stepId) return { error: "That was missing something." };

  const supabase = await createClient();
  const { data: step } = await supabase
    .from("report_entities")
    .select("id, price, name")
    .eq("id", stepId)
    .eq("workspace_id", workspaceId)
    .eq("entity_type", "funnel_step")
    .maybeSingle<{ id: string; price: number | null; name: string }>();

  if (!step) return { error: "That step is not one of this client's." };

  const { data: row } = await supabase
    .from("report_values")
    .select("id, value")
    .eq("workspace_id", workspaceId)
    .eq("month", month)
    .eq("metric_key", STEP_PRICE)
    .eq("entity_id", stepId)
    .maybeSingle<{ id: string; value: number | null }>();

  const decision = decidePrice({
    stored: row?.value ?? null,
    published: await isPublished(supabase, workspaceId, month),
    offerPrice: step.price,
    reason: "use_current",
  });

  if (decision.action === "keep") {
    return {
      error:
        "That month's price did not change. A published month keeps the price it was sent with.",
    };
  }

  const { error } = row
    ? await supabase.from("report_values").update({ value: decision.price }).eq("id", row.id)
    : await supabase.from("report_values").insert({
        workspace_id: workspaceId,
        month,
        metric_key: STEP_PRICE,
        entity_id: stepId,
        value: decision.price,
        entered_by: access.reportUser.id,
      });

  if (error) return { error: `Couldn't update the price: ${error.message}` };

  revalidatePath("/reporting", "layout");
  return { notice: `${step.name} now uses its current price for this month.` };
}
