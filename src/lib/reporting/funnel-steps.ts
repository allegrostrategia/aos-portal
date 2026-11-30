import { percentage, product, sum, type Figure, type Result } from "./formulas.ts";

/**
 * A funnel is the steps it has (Dom, 30 November).
 *
 * §5.5 gave every funnel the same shape — views, opt-ins, purchases —
 * and real ones are not that shape. Marcella's Sovereign Femme runs
 * freebie → low-ticket offer → order bump → upsell → upsell, and the old
 * model could hold the first three and flatten the rest.
 *
 * So a funnel is an ordered list its owner builds, and this module is
 * the whole of what that list *means*: which step a rate is measured
 * against, which steps are money, and what one month of a funnel adds
 * up to.
 *
 * **Pure, and it is the reason this is a module rather than a query.**
 * Three screens draw these numbers — the entry card's running totals,
 * the report's funnel visual and summary row, and the PDF — and a rate
 * worked out three times is a rate that will eventually disagree with
 * itself. It is also the only part of the feature where the arithmetic
 * can be wrong in a way nobody notices: a take rate measured against
 * the wrong step is a plausible number.
 */

export const STEP_TYPES = [
  "page_views",
  "opt_ins",
  "sale",
  "order_bump",
  "upsell",
  "downsell",
  "call_booked",
  "other",
] as const;

export type FunnelStepType = (typeof STEP_TYPES)[number];

/**
 * How each kind of step behaves.
 *
 * `paid` is "somebody hands over money here", which is what decides
 * whether the step carries a price and therefore whether it produces
 * revenue. `againstSale` is Dom's rule: a bump, an upsell and a
 * downsell are all take rates — they are measured against the funnel's
 * Sale step, not against whatever happens to sit above them in the
 * list, because an upsell after an upsell measured against the upsell
 * before it is a number nobody asked for.
 */
export const STEP_KINDS: Record<
  FunnelStepType,
  { label: string; paid: boolean; againstSale: boolean; hint: string }
> = {
  page_views: {
    label: "Page views",
    paid: false,
    againstSale: false,
    hint: "People who landed on a page — a freebie page, a sales page.",
  },
  opt_ins: {
    label: "Opt-ins",
    paid: false,
    againstSale: false,
    hint: "People who gave you their email.",
  },
  sale: {
    label: "Sale",
    paid: true,
    againstSale: false,
    hint: "The thing this funnel sells. Bumps and upsells are measured against it.",
  },
  order_bump: {
    label: "Order bump",
    paid: true,
    againstSale: true,
    hint: "Added at the checkout. Its rate is out of the sales, not out of the step above.",
  },
  upsell: {
    label: "Upsell",
    paid: true,
    againstSale: true,
    hint: "Offered after the sale. Its rate is out of the sales.",
  },
  downsell: {
    label: "Downsell",
    paid: true,
    againstSale: true,
    hint: "Offered after an upsell is declined. Its rate is out of the sales.",
  },
  call_booked: {
    label: "Call booked",
    paid: false,
    againstSale: false,
    hint: "People who booked a call from this funnel.",
  },
  other: {
    label: "Other",
    paid: false,
    againstSale: false,
    hint: "Anything else you count — checkouts started, replies, applications.",
  },
};

/** The step types somebody pays at, which are the ones that carry a price. */
export function stepIsPaid(type: FunnelStepType): boolean {
  return STEP_KINDS[type].paid;
}

/** One step of a funnel, as it is set up. */
export interface FunnelStep {
  id: string;
  name: string;
  stepType: FunnelStepType;
  /** The price it is selling at now. Null on an unpaid step, and on a
   *  paid one nobody has priced yet. */
  price: number | null;
  sortOrder: number;
}

/** What one step holds for one month. */
export interface StepMonth {
  /** People who reached or took it. */
  count: Figure;
  /**
   * The price captured for this month.
   *
   * Not `step.price`: the same rule as the funnel price it replaces
   * (6 October). A published month keeps what it was sent with, so
   * raising a price in December must not move October's revenue.
   */
  priceAtMonth: Figure;
}

export interface StepResult {
  step: FunnelStep;
  count: Result;
  /** The price this month's revenue was worked out at. */
  price: Result;
  /** count × price, on a paid step. Null — never zero — without both. */
  revenue: Result;
  /** As a 0–100 number, like every other rate here. */
  rate: Result;
  /**
   * The step this one's rate is out of, so the screen can say
   * "of the 41 sales" rather than printing a percentage of nothing.
   * Null on the first step, and on a take-rate step in a funnel with no
   * Sale step in it.
   */
  rateOf: { id: string; name: string } | null;
}

export interface FunnelMonthResult {
  rows: StepResult[];
  /** Every paid step's revenue added up. Null if not one of them has a price. */
  revenue: Result;
  /** The first step's count — "how many came in". */
  topOfFunnel: Result;
  /** The Sale step's count out of the top of the funnel, as a percentage. */
  saleConversion: Result;
  /** The Sale step, for the summary row and for the take rates. */
  sale: FunnelStep | null;
}

/**
 * One month of one funnel, worked out.
 *
 * `steps` is taken in the order given and not re-sorted: the caller
 * reads them `order by sort_order`, and a second opinion about the order
 * here is a second place for it to be wrong.
 */
export function calculateFunnelMonth(
  steps: readonly FunnelStep[],
  monthOf: (stepId: string) => StepMonth,
): FunnelMonthResult {
  /**
   * **The first Sale step, not the last and not "a paid one".**
   *
   * A funnel may hold more than one — a two-tier launch sells an entry
   * offer and a flagship — and the take rates have to be out of
   * something stable. The first is the one the bumps and upsells hang
   * off, because that is the one the checkout they are attached to
   * belongs to.
   */
  const sale = steps.find((step) => step.stepType === "sale") ?? null;

  const counts = new Map<string, Result>();
  for (const step of steps) {
    const value = monthOf(step.id).count;
    counts.set(step.id, typeof value === "number" && Number.isFinite(value) ? value : null);
  }

  const rows: StepResult[] = steps.map((step, index) => {
    const month = monthOf(step.id);
    const count = counts.get(step.id) ?? null;

    const price = typeof month.priceAtMonth === "number" ? month.priceAtMonth : null;
    const revenue = stepIsPaid(step.stepType) ? product(count, price) : null;

    /**
     * What this step's rate is out of.
     *
     * A take-rate step falls back to the step above when the funnel has
     * no Sale in it — somebody who has built a bump and not yet the
     * thing it is attached to should see a rate that means something
     * rather than a dash, and "of the step above" is at least true.
     * Never itself: a Sale step immediately after nothing has no rate.
     */
    const against =
      STEP_KINDS[step.stepType].againstSale && sale && sale.id !== step.id
        ? sale
        : (steps[index - 1] ?? null);

    const rate =
      against && against.id !== step.id
        ? percentage(count, counts.get(against.id) ?? null)
        : null;

    return {
      step,
      count,
      price,
      revenue,
      rate,
      rateOf: against && against.id !== step.id ? { id: against.id, name: against.name } : null,
    };
  });

  const revenue = sum(...rows.map((row) => row.revenue));
  const topOfFunnel = rows[0]?.count ?? null;
  const saleCount = sale ? (counts.get(sale.id) ?? null) : null;

  return {
    rows,
    revenue,
    topOfFunnel,
    // Null rather than 100% when the Sale IS the top of the funnel:
    // "100% of the people who bought, bought" is not a conversion.
    saleConversion: sale && sale.id !== steps[0]?.id ? percentage(saleCount, topOfFunnel) : null,
    sale,
  };
}

/**
 * The summary row Dom asked for: "name, top-of-funnel count, sale
 * conversion, total revenue, sorted by revenue".
 *
 * Sorted here rather than in the query because revenue is worked out
 * rather than stored. A funnel with no revenue goes to the bottom and
 * keeps its order among the others — not dropped, because a funnel that
 * made nothing this month is a thing worth seeing.
 */
export interface FunnelSummaryRow<F> {
  funnel: F;
  result: FunnelMonthResult;
}

export function byRevenue<F>(rows: FunnelSummaryRow<F>[]): FunnelSummaryRow<F>[] {
  return [...rows].sort((a, b) => {
    const left = a.result.revenue;
    const right = b.result.revenue;
    if (left === right) return 0;
    if (left === null) return 1;
    if (right === null) return -1;
    return right - left;
  });
}

/**
 * Is there anything in this funnel's month at all?
 *
 * A funnel with steps and no counts is "not filled in", which is what
 * the entry card's collapsed line says — and what keeps a client with
 * twelve funnels from reading twelve identical empty cards.
 */
export function funnelMonthIsEmpty(result: FunnelMonthResult): boolean {
  return result.rows.every((row) => row.count === null);
}

/**
 * One funnel, its steps and what they come to this month.
 *
 * The shape every funnel screen reads: the entry card, the report's
 * summary row, the visual, the year grid and the PDF. Built once per
 * month in `month-figures.ts`, because five readers working it out for
 * themselves is five chances for the rates to disagree.
 */
export interface FunnelWithSteps {
  id: string;
  name: string;
  /** A retired funnel keeps its past months (rule 7). */
  active: boolean;
  steps: FunnelStep[];
  result: FunnelMonthResult;
}

/**
 * Is this the kind of entity a screen should list?
 *
 * **A funnel step is not one of the client's things.** Offers, funnels,
 * ad campaigns and social platforms are the things they set up and can
 * be shown a list of; a step belongs *inside* a funnel and is only ever
 * read through the funnel that holds it.
 *
 * Asked as a rule rather than written out at each call site because
 * getting it wrong is not cosmetic: a client with twelve funnels of
 * three or four steps each would be offered forty-two targets, one per
 * step, in place of twelve. `funnel-steps-not-listed.spec.ts` walks
 * every screen that lists entities and asserts a step is on none of
 * them.
 */
export function entityIsListed(entityType: string | null | undefined): boolean {
  return entityType !== "funnel_step";
}
