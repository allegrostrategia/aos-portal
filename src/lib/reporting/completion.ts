/**
 * "Still to fill in" (§8.1): how much of a category's core is answered.
 *
 * **Its own module, and nothing it imports touches a database.** It used
 * to sit in `month-figures.ts`, which reaches the database through
 * `@/lib` aliases — so it could not be unit-tested without a Supabase
 * client, and it had no tests at all. Three sections that could never be
 * finished is what that cost. Everything it needs from a month is in the
 * structural type below, so the test can hand it four fields and no
 * database.
 *
 * The two functions it does import — `platformAsks` and `isPlatformKind`
 * — are pure, and their own modules import nothing but types, which is
 * what keeps that true. The rule is "no database", not "no code": a
 * second copy of which figures a platform is asked for would be the
 * thing that eventually disagreed.
 */

import { platformAsks } from "./platform-metrics.ts";
import { isPlatformKind } from "./platforms.ts";

/** Exactly what completion reads from a month, and nothing else. */
export interface CompletionInput {
  metrics: {
    key: string;
    category: string;
    input_type: string;
    entity_type: string | null;
  }[];
  /** A month-level figure. Social Media's are counted per platform below. */
  figure: (key: string) => number | null;
  /** §5.8's opening figure: non-null once it has been answered, in any month. */
  openingClients: { inUse: unknown };
  data: {
    entities: {
      id: string;
      entity_type: string;
      active: boolean;
      /**
       * A social platform's kind, which decides WHICH core figures it
       * owes (§5.2's per-platform sets, 17 November). Optional so every
       * caller written before it still type-checks; absent reads as the
       * general set, which is what a platform with no kind shows.
       */
      platform_kind?: string | null;
    }[];
    values: { get: (key: string, entityId: string) => number | null };
  };
  /**
   * How many cells Financials' grids hold for this month.
   *
   * **Financials has no core metric left** since 13 November: revenue is
   * the Actual grid and the four cost totals are the expense grid's
   * buckets, so every figure on that section is pulled. Counted rather
   * than summed, because a month that genuinely took nothing is answered
   * by a typed 0 and a sum cannot tell that from silence.
   *
   * Absent means "not asked" and leaves the section owing nothing, which
   * is what every caller written before this did.
   */
  financialsCells?: { received: number; costs: number };
}

/**
 * How much of a category's core is filled in, for "Still to fill in" (§8.1).
 *
 * "Core" is `report_metrics.input_type`, which the brief seeds from its
 * own §5 — the same distinction §8.1 means by "core fields". There is no
 * second marker beside it, deliberately: two would eventually disagree.
 *
 * Not simply `figure(key) !== null`, for three reasons, each of which
 * was a section that could never finish:
 *
 *   · **Figures that hang off rows.** Offers, Funnels and Ads store
 *     against each offer, funnel and campaign, so a month-level lookup
 *     finds nothing and the category reads 0/3 however much is in it.
 *     A core metric counts as filled when EVERY active row has it —
 *     three offers with two priced is not a finished section. (Until
 *     2 October this was wrong for every client; until 9 October it was
 *     fixed for Offers only, and Funnels and Ads still read zero.)
 *
 *   · **A row-backed section with no rows owes nothing.** A member with
 *     no funnels was shown 0 of 3 for ever — permanently unfinished for
 *     a section that was never going to have anything in it. Nothing set
 *     up means nothing to fill in, which is `total: 0` and done.
 *
 *   · **The figure that is only ever asked once.** "Clients at the
 *     start, when you joined" is entered one time and carried forward —
 *     `computeCarried` reads it across every month up to this one. Asked
 *     monthly it would hold Client Experience open for ever, which is
 *     the one thing a completion marker must never do.
 */

/**
 * The core figure that is asked once rather than every month.
 *
 * Named here rather than flagged in the database because it is the only
 * one: §5.8's opening figure exists so the client-flow sum has somewhere
 * to start, and a second of its kind would be a different design, not
 * another row.
 */
const ASKED_ONCE = "client_experience_clients_at_start_opening";

/**
 * Categories whose figures are stored per row the member sets up.
 *
 * **`social_platform` joined this list on 11 November**, when a client
 * could first have more than one. It was deliberately absent before,
 * and the reasoning was sound at the time: there was exactly one
 * platform row and `figure()` resolved through it. With three platforms
 * that rule says a section is finished when Instagram is, and LinkedIn
 * and TikTok go unfilled with a tick beside them — the one thing a
 * completion marker must never do.
 *
 * So Social Media is counted the way Offers and Ads are: a core figure
 * counts as filled when EVERY live platform has it.
 */
/**
 * **`funnel_step` replaced `funnel` on 30 November**, when a funnel
 * stopped having figures of its own. Its core metric is now
 * `funnels_step_count`, which hangs off a step — so "every live row has
 * it" means every step of every funnel, and a funnel whose bump is
 * blank is not a finished section. `funnel` is left out rather than
 * kept beside it: nothing is stored against a funnel any more, so a
 * category counted by it would owe nothing and tick itself.
 */
const ROW_BACKED = new Set([
  "offer",
  "funnel_step",
  "ad_campaign",
  "social_platform",
]);

export function categoryCompletion(
  figures: CompletionInput,
  category: string,
): { filled: number; total: number } {
  /**
   * **Financials is counted by its grids, not by its metrics.**
   *
   * Every figure on that section is pulled since 13 November — revenue
   * from the Actual grid, the four cost totals from the expense grid's
   * buckets — so counting core metrics would say the section is
   * finished the moment it is opened, which is the opposite failure to
   * the one this module was written for. It owes one thing: the month's
   * figures. A cell on either grid answers it, including a typed 0.
   */
  if (category === "financials") {
    const cells = figures.financialsCells;
    if (!cells) return { filled: 0, total: 0 };
    return { filled: cells.received > 0 || cells.costs > 0 ? 1 : 0, total: 1 };
  }

  const core = figures.metrics.filter(
    (m) => m.category === category && m.input_type === "core",
  );
  if (core.length === 0) return { filled: 0, total: 0 };

  const entityType = core[0].entity_type;
  const found =
    entityType && ROW_BACKED.has(entityType)
      ? figures.data.entities.filter((e) => e.entity_type === entityType && e.active)
      : null;

  /**
   * **No platforms is not the same as no funnels.**
   *
   * A member with no funnels has nothing to fill in, and saying so is
   * the whole reason `total: 0` exists. A client with no platform row
   * has simply never saved a Social Media figure — the first save
   * creates the row — so "nothing owed" would mark the section finished
   * for somebody who has entered nothing at all. Asked at month level
   * instead, which is exactly what this did before a client could have
   * a second platform.
   */
  const rows = found && found.length === 0 && entityType === "social_platform" ? null : found;

  // Nothing set up is nothing owed — not a section that can never finish.
  if (rows && rows.length === 0) return { filled: 0, total: 0 };

  /**
   * Which rows owe a given figure.
   *
   * Every row, except on Social Media since 17 November: a figure set
   * per platform means Instagram is never asked for impressions and
   * LinkedIn is never asked for saves, so "every platform has it" would
   * make the section impossible to finish the moment a client had two
   * kinds. It counted 7 core figures on every platform until today and
   * would have counted 18.
   */
  const owing = (metric: (typeof core)[number]) => {
    if (!rows) return null;
    if (entityType !== "social_platform") return rows;
    return rows.filter((row) =>
      platformAsks(metric.key, isPlatformKind(row.platform_kind) ? row.platform_kind : null),
    );
  };

  /**
   * And a figure no platform is asked for is not owed by anybody, so it
   * is not in the total either — the same rule as a member with no
   * funnels owing nothing, one level down.
   */
  const counted = core.filter((metric) => {
    const asked = owing(metric);
    return asked === null || asked.length > 0;
  });

  const isFilled = (metric: (typeof core)[number]) => {
    // Asked once, so it counts from whichever month it was answered in.
    if (metric.key === ASKED_ONCE) return figures.openingClients.inUse !== null;
    const asked = owing(metric);
    if (asked) return asked.every((row) => figures.data.values.get(metric.key, row.id) !== null);
    return figures.figure(metric.key) !== null;
  };

  return { filled: counted.filter(isFilled).length, total: counted.length };
}

/**
 * The four fields decision 28 moved out of core, which stay on screen.
 *
 * Nina's decision 28 (28 October) made these optional so they stop
 * holding a section orange: every core field has to be filled before a
 * section counts as finished, and these four are not numbers somebody
 * would chase.
 *
 * **Optional normally means "behind + Add more detail", and these four
 * are the exception** (Dom, 29 October). Making them optional moved
 * them behind the disclosure as a side effect of what "optional" has
 * always meant here, and that is a bigger change than she asked for —
 * cash in bank in particular is a figure that would simply stop being
 * entered. They sit in the main list with the word "optional" beside
 * them instead.
 *
 * Named by key rather than inferred, because there is no property that
 * distinguishes them: they are optional in exactly the same way as
 * every other optional field. What is different is their history, and
 * history is not a column.
 */
export const VISIBLE_OPTIONAL = new Set([
  "trial_reels_hours_spent_on_trial_reels",
  "offers_hours_spent_delivering",
  "ads_revenue_from_ads",
  "financials_cash_in_bank_at_month_end",
]);



/**
 * Where a section stands, for the entry screen's tab markers.
 *
 * The type lives here with `categoryCompletion`, which decides it; the
 * function that walks every category is in `month-figures.ts`, because it
 * needs the category list and this module deliberately imports nothing but
 * types — that is what makes it testable without a database.
 */
export type SectionState = "done" | "started" | "empty";
