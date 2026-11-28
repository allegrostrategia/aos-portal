import type { CategoryKey } from "./categories.ts";

/**
 * Does this client get this section? (§8.1, and Nina's 27 November ask.)
 *
 * `hidden_categories` has decided this since 30 September, but every
 * screen asked it for itself — ten copies of
 * `ctx.workspace.hidden_categories.includes(…)` — and five places never
 * asked at all: the Overview's target bars, its year grid, its trend
 * chart, the benchmarks screen and the Financials CSV. A client with
 * Social Media turned off still had a Followers row in their year
 * table. One function instead, so a screen written next month cannot
 * quietly be the eleventh copy or the sixth omission.
 *
 * **Display only, and that is the whole design** (Dom, 9 October; held
 * again 27 November). Hiding a section deletes nothing: the figures stay
 * in `report_values`, the targets stay, un-hiding brings all of it back
 * exactly as it was. Rule 7, applied to a toggle.
 *
 * **Which is why this never goes near `getMonthFigures`.** It is
 * tempting — `visibleMetrics` already drops the offer-hours figures
 * there, one list for every reader — and it would be wrong twice over:
 *
 *   · `getMonthFigures` builds `metricEntityType` from that list, and
 *     that map is what decides whether a figure is read at month level
 *     or against a row. A metric missing from it stops resolving rather
 *     than stops showing.
 *
 *   · Figures cross sections. Offers' revenue reaches Financials, Ads'
 *     leads reach Leads & Conversions — so a client who does not get
 *     Offers must still get the right Revenue. Filtering the input to
 *     the arithmetic would blank the figure that was pulled, which is
 *     not hiding a section, it is losing a number.
 *
 * So the figures are worked out whole, every month, for everybody, and
 * this decides what is drawn. `shown.test.ts` holds both halves of that
 * promise.
 */

/** Just enough of a workspace to answer it. */
export interface HidesCategories {
  hidden_categories: readonly string[];
}

/** Whether one section appears for this client. */
export function categoryShown(workspace: HidesCategories, category: string): boolean {
  return !workspace.hidden_categories.includes(category);
}

/**
 * The sections this client gets, in the order they were given in.
 *
 * Takes the list rather than reading `CATEGORIES` itself: the callers
 * want different lists — every category, the entry ones, the shipped
 * ones — and the question is the same for all of them.
 */
export function shownCategories<T extends { key: CategoryKey }>(
  categories: readonly T[],
  workspace: HidesCategories,
): T[] {
  return categories.filter((category) => categoryShown(workspace, category.key));
}

/**
 * The figures that belong to a section this client gets.
 *
 * Anything that hangs off a hidden section goes with it — "Instagram
 * followers" when Social Media is off — which is the same rule one
 * level down, and the reason the year grid and the target bars can be
 * one line each.
 */
export function shownMetrics<T extends { category: CategoryKey }>(
  metrics: readonly T[],
  workspace: HidesCategories,
): T[] {
  return metrics.filter((metric) => categoryShown(workspace, metric.category));
}

/**
 * The trend charts a client gets, with any hidden section's line taken
 * out of them.
 *
 * A chart is declared as a title and a list of metric keys, and the
 * keys do not have to come from the screen the chart is on: the
 * Overview's "Revenue vs profit" is two Financials figures, so a client
 * without Financials was still shown their revenue as a line. Series
 * first, then the chart — losing the whole chart because one of two
 * lines is hidden would take a figure they DO get off the page with it.
 *
 * Applied wherever a chart is drawn, including the two screens where it
 * changes nothing today. Every cross-section chart in `trends.ts` is on
 * the Overview at the moment; that is a fact about this month's charts,
 * not a rule, and the fourteenth chart somebody declares should not
 * depend on remembering this.
 */
export function shownCharts<S extends { series: { metricKey: string }[] }>(
  charts: readonly S[],
  metrics: readonly { key: string; category: CategoryKey }[],
  workspace: HidesCategories,
): S[] {
  const categoryOf = new Map(metrics.map((m) => [m.key, m.category]));
  const kept: S[] = [];

  for (const chart of charts) {
    const series = chart.series.filter((one) => {
      const category = categoryOf.get(one.metricKey);
      // A key with no metric behind it is somebody's typo, and hiding it
      // here would hide the typo too. Left in, to be found.
      return category === undefined || categoryShown(workspace, category);
    });
    if (series.length === 0) continue;
    // Spread rather than mutate: these specs are module-level constants,
    // shared by every workspace in the process. One client with Offers
    // turned off would otherwise turn it off for the next request too.
    kept.push(series.length === chart.series.length ? chart : ({ ...chart, series } as S));
  }

  return kept;
}
