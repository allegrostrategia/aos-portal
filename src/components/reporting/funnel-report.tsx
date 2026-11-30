import { Card, SectionTitle } from "@/components/ui/card";
import { FunnelStepsChart } from "./charts/funnel-steps-chart";
import { TrendChart } from "./charts/trend-chart";
import { IconCircle } from "./icons";
import { YearTable } from "./year-rows";
import { formatValue } from "@/lib/reporting/format";
import { stepRateSeries, funnelYearRows } from "@/lib/reporting/funnel-history";
import { byRevenue, type FunnelMonthResult, type FunnelWithSteps } from "@/lib/reporting/funnel-steps";

/**
 * Funnels, for a client with twelve of them (Dom, 30 November).
 *
 * **The layout is the feature here**, and it is a correction: the old
 * page drew one table with a column per funnel, which Marcella's many
 * funnels turned into a wall nobody could read without scrolling
 * sideways. So:
 *
 *   · a summary first — one row per funnel, sorted by what it made;
 *   · a card per funnel under it, each with its own picture, its own
 *     rates over the year and its own year grid.
 *
 * Nothing on this page scrolls sideways at desktop width. The summary is
 * four columns, which fits anywhere; the year grid is the house one,
 * whose width is measured against the card it sits in (see `YearTable`);
 * and the funnel pictures are a two-up grid that becomes one-up below
 * `lg`.
 */

export interface FunnelYears {
  /** funnel id → one result per month of the year, oldest first. */
  byFunnel: Map<string, FunnelMonthResult[]>;
  /** Short month labels for the chart's x axis. */
  months: string[];
  /** The calendar year the grid is of. */
  year: number;
  /** 0–11, or -1 when the month being read is not in that year. */
  currentMonthIndex: number;
}

/**
 * One row per funnel: name, how many came in, what share bought, what it
 * made. Sorted by revenue, which is the order somebody actually wants to
 * read twelve funnels in.
 */
export function FunnelSummary({
  funnels,
  currency,
}: {
  funnels: FunnelWithSteps[];
  currency: string;
}) {
  const rows = byRevenue(funnels.map((funnel) => ({ funnel, result: funnel.result })));
  if (rows.length === 0) return null;

  const total = rows.reduce<number | null>((running, { result }) => {
    if (result.revenue === null) return running;
    return (running ?? 0) + result.revenue;
  }, null);

  return (
    <Card className="mt-6" padded={false}>
      <div className="p-5 sm:p-6">
        <SectionTitle icon={<IconCircle name="funnels" tone="sky" />}>
          Every funnel this month
        </SectionTitle>
      </div>

      {/* Four columns. No `min-w`, no scroller: this is the table that
          used to be one column per funnel. */}
      <table className="w-full table-fixed text-left">
        <colgroup>
          <col />
          <col className="w-[7rem] sm:w-[9rem]" />
          <col className="hidden w-[9rem] sm:table-column" />
          <col className="w-[7rem] sm:w-[9rem]" />
        </colgroup>
        <thead>
          <tr className="border-y border-ink/8 text-caption uppercase text-ink/55">
            <th scope="col" className="px-5 py-2.5 font-medium sm:px-6">Funnel</th>
            <th scope="col" className="px-2 py-2.5 text-right font-medium">In at the top</th>
            {/* Dropped below `sm` rather than wrapped: four right-aligned
                columns on a 390px screen leaves about 60px each, and a
                heading that wraps to three lines is not a heading. */}
            <th scope="col" className="hidden px-2 py-2.5 text-right font-medium sm:table-cell">
              Bought
            </th>
            <th scope="col" className="px-5 py-2.5 text-right font-medium sm:px-6">Revenue</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ funnel, result }) => (
            <tr key={funnel.id} data-funnel-row={funnel.id} className="border-b border-ink/8 last:border-0">
              <th scope="row" className="px-5 py-3 text-body font-medium text-ink sm:px-6">
                {/* Straight to its own card further down the page, which
                    is what "or opened from the summary" means on a page
                    with twelve of them. */}
                <a href={`#funnel-${funnel.id}`} className="underline-offset-4 hover:underline">
                  {funnel.name}
                </a>
                <span className="block truncate text-caption font-normal text-ink/55">
                  {result.rows.length === 0
                    ? "No steps set up yet"
                    : result.rows.map((row) => row.step.name).join(" → ")}
                </span>
              </th>
              <td className="px-2 py-3 text-right font-num text-body text-ink">
                {formatValue(result.topOfFunnel, "count")}
              </td>
              <td className="hidden px-2 py-3 text-right font-num text-body text-ink sm:table-cell">
                {formatValue(result.saleConversion, "percent")}
              </td>
              <td className="px-5 py-3 text-right font-num text-body text-ink sm:px-6">
                {formatValue(result.revenue, "currency", currency)}
              </td>
            </tr>
          ))}
        </tbody>
        {total === null ? null : (
          <tfoot>
            <tr className="border-t border-ink/15">
              <th scope="row" className="px-5 py-3 text-body font-medium text-ink sm:px-6">
                All funnels
              </th>
              <td />
              <td className="hidden sm:table-cell" />
              <td
                data-funnel-total
                className="px-5 py-3 text-right font-num text-body font-semibold text-ink sm:px-6"
              >
                {formatValue(total, "currency", currency)}
              </td>
            </tr>
          </tfoot>
        )}
      </table>

      <p className="px-5 py-4 text-caption text-ink/55 sm:px-6">
        &ldquo;Bought&rdquo; is the sale step as a share of the people who came in at the
        top. A price is the one the step was selling at when the month was put together, so
        this month&rsquo;s revenue does not change if a price does.
      </p>
    </Card>
  );
}

/** One card per funnel: its picture, its rates over the year, its year grid. */
export function FunnelSections({
  funnels,
  years,
  currency,
}: {
  funnels: FunnelWithSteps[];
  years: FunnelYears;
  currency: string;
}) {
  const ordered = byRevenue(funnels.map((funnel) => ({ funnel, result: funnel.result })));
  if (ordered.length === 0) return null;

  return (
    <>
      {ordered.map(({ funnel, result }) => {
        const year = years.byFunnel.get(funnel.id) ?? [];
        const series = stepRateSeries(funnel.steps, year);
        const rows =
          year.length === years.months.length
            ? funnelYearRows(funnel.steps, year, years.months.length)
            : [];

        return (
          <Card key={funnel.id} id={`funnel-${funnel.id}`} className="mt-6">
            <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
              <SectionTitle icon={<IconCircle name="funnels" tone="sky" />}>
                {funnel.name}
              </SectionTitle>
              <p className="font-num text-body text-ink">
                {formatValue(result.revenue, "currency", currency)}
                <span className="ml-2 text-caption text-ink/55">this month</span>
              </p>
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <FunnelStepsChart rows={result.rows} currency={currency} />

              <div className="min-w-0">
                <p className="mb-2 text-caption uppercase tracking-wide text-ink/45">
                  Each step&rsquo;s rate, month by month
                </p>
                <TrendChart
                  series={series}
                  months={years.months}
                  unit="percent"
                  narrow
                  emptyMessage="Two months of figures are needed before there is a line to draw."
                />
              </div>
            </div>

            {rows.length === 0 ? null : (
              // Folded away, because a client with twelve funnels does not
              // want twelve year grids open at once — and the summary at
              // the top is what they read first.
              <details className="group mt-5 border-t border-ink/8 pt-3">
                <summary className="cursor-pointer list-none text-small text-ink/70 underline underline-offset-4 transition hover:text-ink">
                  {funnel.name} month by month, {years.year}
                </summary>
                <div className="mt-3">
                  <YearTable
                    rows={rows}
                    year={years.year}
                    currency={currency}
                    currentMonthIndex={years.currentMonthIndex}
                    wrap={false}
                  />
                </div>
              </details>
            )}
          </Card>
        );
      })}
    </>
  );
}
