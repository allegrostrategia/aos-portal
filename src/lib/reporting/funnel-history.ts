import { calculateFunnelMonth, type FunnelMonthResult, type FunnelStep } from "./funnel-steps.ts";
import type { YearRow } from "./year-table.ts";

/**
 * A funnel across a run of months (Dom, 30 November: "each step's rate
 * month by month as a chart, and the year view").
 *
 * **It works each month out with the same function the month itself
 * uses.** The alternative — reading a stored rate, or dividing two
 * history arrays here — is how the November figure on a chart comes to
 * disagree with the November figure on the report, and the take rates
 * are exactly where that would happen: a chart dividing step n by step
 * n−1 would draw the upsell as a share of the bump while the report
 * draws it as a share of the sales, and both would look right.
 *
 * Pure. The history arrays come from `getEntityHistory`, which is the
 * only part that needs a database.
 */

/** metric → entity id → one value per month, oldest first. */
export type EntityHistory = Map<string, (number | null)[]>;

export function funnelYear(
  steps: readonly FunnelStep[],
  counts: EntityHistory,
  prices: EntityHistory,
  monthCount: number,
): FunnelMonthResult[] {
  return Array.from({ length: monthCount }, (_, index) =>
    calculateFunnelMonth(steps, (stepId) => ({
      count: counts.get(stepId)?.[index] ?? null,
      priceAtMonth: prices.get(stepId)?.[index] ?? null,
    })),
  );
}

/**
 * One line per step, for the rate chart.
 *
 * A step with no rate in any month is left out rather than drawn as a
 * flat nothing: the first step never has one, so every funnel would
 * otherwise carry a legend entry for a line that cannot exist.
 */
export function stepRateSeries(
  steps: readonly FunnelStep[],
  year: FunnelMonthResult[],
): { label: string; points: (number | null)[] }[] {
  return steps
    .map((step) => ({
      label: step.name,
      points: year.map(
        (month) => month.rows.find((row) => row.step.id === step.id)?.rate ?? null,
      ),
    }))
    .filter((series) => series.points.some((point) => point !== null));
}

/**
 * The year grid for one funnel: a row per step, then the money.
 *
 * Counts rather than rates, because a grid of percentages cannot be
 * totalled and the column at the end of this table is a total. The rates
 * are the chart above it; this is "how many, each month".
 */
export function funnelYearRows(
  steps: readonly FunnelStep[],
  year: FunnelMonthResult[],
  monthCount: number,
): YearRow[] {
  const rows: YearRow[] = [];

  for (const step of steps) {
    const values = year.map(
      (month) => month.rows.find((row) => row.step.id === step.id)?.count ?? null,
    );
    // A step with nothing in it all year is a row of twelve dashes.
    if (!values.some((value) => value !== null)) continue;

    rows.push({
      key: `funnels_step_count:${step.id}`,
      label: step.name,
      unit: "count",
      goodDirection: "up",
      values,
      summary: { value: total(values), kind: "total" },
    });
  }

  const revenue = year.map((month) => month.revenue);
  if (revenue.some((value) => value !== null)) {
    rows.push({
      key: `funnels_revenue:${steps[0]?.id ?? "none"}`,
      label: "Revenue",
      unit: "currency",
      goodDirection: "up",
      values: revenue,
      summary: { value: total(revenue), kind: "total" },
    });
  }

  // The caller asked for this many months; a funnel with fewer is a bug
  // in the caller, not a shorter year.
  for (const row of rows) {
    if (row.values.length !== monthCount) {
      throw new Error(
        `funnelYearRows: ${row.label} has ${row.values.length} months, expected ${monthCount}`,
      );
    }
  }

  return rows;
}

/** Null when nothing is known, so a row of dashes totals to a dash. */
function total(values: (number | null)[]): number | null {
  const known = values.filter((value): value is number => value !== null);
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0);
}
