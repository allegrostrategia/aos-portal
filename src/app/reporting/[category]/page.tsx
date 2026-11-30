import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { KpiCard } from "@/components/reporting/kpi-card";
import { MonthBeingPrepared } from "@/components/reporting/month-holding";
import { StrategistNotes } from "@/components/reporting/notes";
import { PublishBadge, ReportShell } from "@/components/reporting/report-shell";
import { buttonClasses } from "@/components/ui/button";
import { Card, SectionTitle } from "@/components/ui/card";
import { IconCircle, toneFor } from "@/components/reporting/icons";
import { CATEGORY_ICONS } from "@/components/reporting/report-shell";
import { STAGE_3, categoryBySlug } from "@/lib/reporting/categories";
import { reportHref, resolveReportContext, reportSearch }
  from "@/lib/reporting/context";
import { categoryShown, shownCharts } from "@/lib/reporting/shown";
import {
  CHANGE_TONE_CLASS,
  changeTone,
  formatChange,
  formatValue,
} from "@/lib/reporting/format";
import { getMonthFigures, offerBreakdown } from "@/lib/reporting/month-figures";
import { TopItemsReport } from "@/components/reporting/top-items";
import { getTargets, getTopItems } from "@/lib/reporting/queries";
import { getTopPosts } from "@/lib/reporting/top-post-queries";
import { TopPostsReport } from "@/components/reporting/top-posts";
import { getEntityHistory, getFigureHistory } from "@/lib/reporting/figure-history";
import {
  buildEntityYearRows,
  buildYearRows,
  calendarYear,
  splitYearRows,
} from "@/lib/reporting/year-table";
import { YearTable } from "@/components/reporting/year-rows";
import { OfferCard } from "@/components/reporting/offer-card";
import { PotentialRevenue } from "@/components/reporting/potential-revenue";
import { GroupedBarChart } from "@/components/reporting/charts/grouped-bar-chart";
import { monthLabel, monthsEndingAt, shortMonthLabel } from "@/lib/reporting/months";
import { metricIcon } from "@/lib/reporting/metric-icons";
import { TrendPanel } from "@/components/reporting/trend-panel";
import {
  DRAWN_ELSEWHERE,
  HEADLINE_METRICS,
  chartsFor,
  trendMetricKeys,
  trendMonthsNeeded,
} from "@/lib/reporting/trends";
import { platformOrdered } from "@/lib/reporting/platform-metrics";
import { monthOnMonthChange } from "@/lib/reporting/formulas";
import {
  CallWinsTable,
  CampaignTable,
} from "@/components/reporting/report-tables";
import { FunnelChart } from "@/components/reporting/charts/funnel-chart";
import { FunnelSections, FunnelSummary } from "@/components/reporting/funnel-report";
import { funnelYear } from "@/lib/reporting/funnel-history";
import { funnelMonthIsEmpty } from "@/lib/reporting/funnel-steps";
import { BarChart } from "@/components/reporting/charts/bar-chart";
import { DonutChart } from "@/components/reporting/charts/donut-chart";
import {
  confirmedRecurringAhead,
  costBreakdown,
  forecastAhead,
  callFunnel,
  hourlyRateByOffer,
  leadsBySource,
  revenueByOffer,
} from "@/lib/reporting/chart-data";

export const metadata: Metadata = {
  title: "Monthly Report — aOS",
};

/**
 * One category's report page, for any category.
 *
 * Generated from the metric list like the entry screen is, for the same
 * reason (§9). The mockup's per-category charts — the follower line, the
 * funnel graphic, the donut — are Stage 3's, alongside the traffic lights
 * they share their colour rules with.
 *
 * Offers gets a block of its own, because it is the one Stage 2 category
 * whose figures are per-row rather than per-month and a flat list of metrics
 * would say nothing about which offer earned what.
 */
export default async function CategoryReportPage({
  params,
  searchParams,
}: PageProps<"/reporting/[category]">) {
  const { category: slug } = await params;
  const search = await searchParams;

  const category = categoryBySlug(slug);
  if (!category || category.key === "overview") notFound();

  const ctx = await resolveReportContext(reportSearch(search));

  if (!categoryShown(ctx.workspace, category.key)) notFound();

  const figures = await getMonthFigures(ctx);
  const topItems =
    category.key === "trial_reels"
      ? await getTopItems(ctx.workspace.id, ctx.month.month)
      : null;
  // On a published month, the month it was compared against comes from
  // the snapshot too. `ctx.month.previous` is the previous month the
  // VIEWER can see, and a client sees published ones only — so without
  // this, unpublishing July turns "vs. July" into "No month to compare"
  // on an August that still holds July's figures.
  const comparedWith = figures.carried?.previousMonth ?? ctx.month.previous;
  const previousLabel = comparedWith ? monthLabel(comparedWith).split(" ")[0] : null;

  /**
   * **In the platform's own order and its own words** (§5.2's
   * per-platform sets, 17 November), and filtering nothing.
   *
   * `platformOrdered` renames and reorders; it does not take anything
   * out. It cannot: the two lists below already drop every metric whose
   * figure is null, so this page shows the figures the month HOLDS — and
   * that is the whole reason a platform's kind is safe to correct after
   * a month has gone out. A filter here would be the one thing able to
   * take a row off a report a client has already been sent.
   */
  const platformKind = figures.platformKind;
  const metrics = platformOrdered(
    figures.metrics.filter((m) => m.category === category.key),
    platformKind,
  );
  /**
   * **Named, where a category says which six** (13 November). The rule
   * below gives the right six everywhere else; on Financials it gave
   * two revenue halves and three cost buckets, leaving Profit and the
   * margin in the overflow panel under a donut already drawing those
   * buckets.
   */
  const named = HEADLINE_METRICS[category.key];
  const headline = named
    ? named
        .map((key) => metrics.find((m) => m.key === key))
        .filter((m): m is NonNullable<typeof m> => !!m)
        // A figure nobody has entered is still not a card: the same
        // rule the general one applies, so an empty month stays empty
        // rather than showing six dashes.
        .filter((m) => figures.figure(m.key) !== null)
    : metrics
    // **A pulled figure is a headline like any other** (Nina, 3 November:
    // "New leads from ads" on Leads & Conversions). It already existed and
    // was already computed — Ads' campaign totals feed it — and the only
    // reason she could not see it was this line, which let a figure be a
    // card if it was typed or worked out but not if it came from another
    // tab. Where a number came from is the team's business, not the
    // reader's. The two other pulled figures are "New clients" on Client
    // Experience and "Revenue from offers" on Financials, which become
    // cards too and should have been all along; the fourth,
    // "Active clients at start", is unimplemented and so always null,
    // which the next line drops.
        .filter((m) => ["core", "calc", "pulled"].includes(m.input_type))
        .filter((m) => figures.figure(m.key) !== null)
        .slice(0, 6);
  // **And not what a panel on this page already draws** (13 November):
  // the four cost buckets sat in this list under a donut whose slices
  // were those same figures, with the same numbers beside them.
  const elsewhereOnThisPage = DRAWN_ELSEWHERE[category.key] ?? [];
  const rest = metrics.filter(
    (m) =>
      !headline.includes(m) &&
      !elsewhereOnThisPage.includes(m.key) &&
      figures.figure(m.key) !== null,
  );

  /**
   * **"vs. August" only when August has something to compare.**
   *
   * The label came from the month, so a month that exists but holds no
   * figures put "vs. August" at the top of a panel whose every row said
   * nothing of the kind, beside cards all reading "No month to compare"
   * (Dom, 13 November).
   */
  const anythingToCompare = rest.some((m) => figures.previousFigure(m.key) !== null);

  /**
   * Twelve months behind this one, for the sparklines and this category's
   * trend charts.
   *
   * Stage 3, so the switch is asked before the database is — these pages
   * are ones a client already opens, and the promise Stage 3 made is that
   * pushing it changes nothing they see until `PRODUCTION_STAGE` moves.
   *
   * The span is the longest any one chart asks for, and the shorter charts
   * take the tail of it: one load rather than one per chart, and the six-
   * month chart beside the twelve-month one is then reading the same rows.
   *
   * Computed, not read: save rate and share rate are
   * `calc` — saves ÷ reach, shares ÷ reach — and have never had a row in
   * `report_values`, so reading them would have drawn an empty chart under
   * a confident title.
   */
  const trendSpecs = STAGE_3
    ? shownCharts(chartsFor(category.key, platformKind), figures.metrics, ctx.workspace)
    : [];
  const historySpan = STAGE_3
    ? Math.max(12, trendMonthsNeeded(category.key, platformKind))
    : 0;
  const historyMonths = STAGE_3 ? monthsEndingAt(ctx.month.month, historySpan) : [];
  const historyKeys = STAGE_3
    ? [...new Set([...headline.map((m) => m.key), ...trendMetricKeys(category.key, platformKind)])]
    : [];
  const history = STAGE_3
    ? await getFigureHistory({
        workspaceId: ctx.workspace.id,
        months: historyMonths,
        metricKeys: historyKeys,
        metrics: figures.metrics,
        platformKind,
        platform: figures.platform?.id ?? null,
      })
    : new Map<string, (number | null)[]>();
  /**
   * **"Your year, month by month"** (Nina, 15 November): the page's own
   * figures as rows, January to December, the way her finance tracker
   * reads. A chart shows a line rising; a grid lets you find the month
   * it stopped.
   *
   * Its own read rather than a slice of the trend history: that one
   * ends at the month being read and runs backwards, so for a report on
   * March it would hold last year's October and none of this year's
   * summer. A calendar year is what a year total means.
   */
  const yearMonths = calendarYear(ctx.month.month);
  // Month-level figures only — the per-row ones are the block below, and
  // read here they would be twelve empty cells under a real label.
  // Social Media's are the exception: every one of its figures hangs off a
  // platform, and `getFigureHistory` is given which one.
  const yearMetrics = metrics.filter(
    (m) =>
      m.unit !== "text" && (!m.entity_type || m.entity_type === "social_platform"),
  );
  const yearHistory = await getFigureHistory({
    workspaceId: ctx.workspace.id,
    months: yearMonths,
    metricKeys: yearMetrics.map((m) => m.key),
    metrics: figures.metrics,
    platformKind,
    platform: figures.platform?.id ?? null,
  });
  /**
   * The per-row figures too. Funnels is entirely per-funnel, so without
   * these its year table was empty; Ads and Offers were showing their
   * month-level totals and none of the campaign or offer figures that
   * are most of those pages.
   */
  /**
   * **Funnels builds its own, one per funnel** (Dom, 30 November: "one
   * per funnel inside its card, not all funnels in one grid"). The
   * generic grid below is metric × entity, which for a client with
   * twelve funnels of five steps each is sixty rows in one table — the
   * wall this rebuild exists to remove.
   */
  const yearEntityType = metrics.find((m) => m.entity_type)?.entity_type ?? null;
  const yearEntities =
    yearEntityType && yearEntityType !== "social_platform" && category.key !== "funnels"
      ? figures.data.entities.filter((e) => e.entity_type === yearEntityType)
      : [];
  const yearEntityMetrics = metrics.filter((m) => m.entity_type === yearEntityType);
  const yearEntityHistory = new Map<string, Map<string, (number | null)[]>>();
  if (yearEntities.length > 0) {
    await Promise.all(
      yearEntityMetrics.map(async (metric) => {
        yearEntityHistory.set(
          metric.key,
          await getEntityHistory({
            workspaceId: ctx.workspace.id,
            months: yearMonths,
            metricKey: metric.key,
            entityIds: yearEntities.map((e: { id: string }) => e.id),
          }),
        );
      }),
    );
  }

  const yearRows = [
    ...buildYearRows(yearMetrics, yearHistory),
    ...buildEntityYearRows(
      yearEntityMetrics,
      yearEntities.map((e: { id: string; name: string }) => ({ id: e.id, name: e.name })),
      yearEntityHistory,
    ),
  ];
  const currentMonthIndex = yearMonths.indexOf(ctx.month.month);

  /**
   * Every funnel's year, in two reads rather than two per funnel.
   *
   * `getEntityHistory` takes a list of entity ids, so one call covers
   * every step of every funnel — which matters on the client this
   * rebuild is for, who has more than ten.
   *
   * The months are then worked out by the same function the month on
   * screen uses (`funnelYear` → `calculateFunnelMonth`), so a rate on
   * the chart and the same rate on the picture above it cannot be
   * arrived at two ways. Dividing two history arrays here instead is
   * exactly how the upsell line would come to be a share of the bump
   * on one and a share of the sales on the other.
   */
  const funnelStepIds =
    category.key === "funnels"
      ? figures.funnelRows.flatMap((funnel) => funnel.steps.map((step) => step.id))
      : [];
  const [funnelCounts, funnelPrices] = await Promise.all([
    funnelStepIds.length > 0
      ? getEntityHistory({
          workspaceId: ctx.workspace.id,
          months: yearMonths,
          metricKey: "funnels_step_count",
          entityIds: funnelStepIds,
        })
      : Promise.resolve(new Map<string, (number | null)[]>()),
    funnelStepIds.length > 0
      ? getEntityHistory({
          workspaceId: ctx.workspace.id,
          months: yearMonths,
          metricKey: "funnels_step_price_at_month",
          entityIds: funnelStepIds,
        })
      : Promise.resolve(new Map<string, (number | null)[]>()),
  ]);

  const funnelYears = {
    byFunnel: new Map(
      figures.funnelRows.map((funnel) => [
        funnel.id,
        funnelYear(funnel.steps, funnelCounts, funnelPrices, yearMonths.length),
      ]),
    ),
    months: yearMonths.map(shortMonthLabel),
    year: Number(ctx.month.month.slice(0, 4)),
    currentMonthIndex,
  };


  const axis = historyMonths.map(shortMonthLabel);
  // Only a chart with a `targetFor` needs these, so a category with no
  // such chart does not spend the round trip.
  const chartTargets = trendSpecs.some((spec) => spec.targetFor)
    ? await getTargets(ctx.workspace.id, ctx.month.month)
    : new Map<string, number>();

  /**
   * Six months of revenue, one series per offer (the mockup's "Revenue by
   * offer", Phase 4).
   *
   * **This month's offers, in this month's order.** The donut, the hourly
   * rate bars and this chart all walk `offerBreakdown(figures)`, so the
   * nth offer wears the nth colour in all three and a reader can carry one
   * across the page. An offer that sold in April and not in September is
   * not on this page at all — the same rule the donut has always followed,
   * stated here because this chart is the one where it shows.
   *
   * `offers_revenue_this_month` is stored per offer, so this is a plain
   * query rather than `getFigureHistory`: there is nothing to work out.
   */
  const offerRows = category.key === "offers" ? offerBreakdown(figures) : [];
  const offerMonths = STAGE_3 ? historyMonths.slice(-6) : [];
  const offerHistory =
    offerRows.length > 0 && offerMonths.length > 0
      ? await getEntityHistory({
          workspaceId: ctx.workspace.id,
          months: offerMonths,
          metricKey: "offers_revenue_this_month",
          entityIds: offerRows.map(({ offer }) => offer.id),
        })
      : new Map<string, (number | null)[]>();

  // This platform's top three, for the card under the figures (Nina,
  // 11 November). RLS decides whether a client may read them: published
  // month, or nothing.
  const topPosts =
    category.key === "social_media"
      ? await getTopPosts(ctx.workspace.id, ctx.month.month, figures.platform?.id ?? null)
      : [];

  const notes = figures.data.notes.filter(
    (n) => n.note_type === "strategist" && n.category === category.key,
  );
  const mine = notes.find((n) => n.author_id === ctx.reportUser.id) ?? null;

  // §4: "A category with no data for a month doesn't appear in that month's
  // report. No toggles needed." Here that means saying so plainly rather than
  // drawing a page of dashes.
  //
  // **A category whose figures hang off a row has none at month level.**
  // Counting only month-level figures called Offers empty on a month with
  // offers in it, whenever those offers produced no month-level total —
  // units sold entered but no revenue yet, say — and the page then said
  // "Nothing for August" directly above the table of offers it drew next.
  const entityRows =
    category.key === "offers"
      ? figures.offerRows.length
      : category.key === "ads"
        ? figures.campaignRows.filter((row) => row.spend !== null).length
        : category.key === "funnels"
          ? figures.funnelRows.filter((row) => !funnelMonthIsEmpty(row.result)).length
          : 0;

  // **Top posts count as something in the month** (11 November). A
  // Social Media month with three posts and no typed figures is not an
  // empty month — and before this line it drew "Nothing for September"
  // directly above the three links it then rendered.
  const empty =
    headline.length === 0 && rest.length === 0 && entityRows === 0 && topPosts.length === 0;

  /**
   * **The note sits above the figures on Social Media** (Dom, 18
   * November), and under them everywhere else.
   *
   * It is written per SECTION — one note for Social Media in a month —
   * but Social Media is the only page with a platform switcher, so
   * sitting at the bottom it read as a note about whichever platform
   * you were looking at. The YouTube page ended a screen of watch time
   * and subscribers with a paragraph about Instagram reels.
   *
   * Above the figures is as high as a card goes: the switcher itself is
   * in the page header, beside the month. So it is the first thing in
   * the body and everything platform-specific is below it, which is
   * what makes it read as the section's note rather than a platform's.
   *
   * Only this page moves, because only this page has the problem — the
   * other ten have nothing to be mistaken for. **Nina's call in the
   * end**; this is the default until she says otherwise.
   */
  const noteOnTop = category.key === "social_media";
  const strategistNote = (
    <StrategistNotes
      notes={notes}
      canWrite={ctx.canEdit && ctx.workspace.kind === "retainer"}
      workspaceId={ctx.workspace.id}
      month={ctx.month.month}
      category={category.key}
      mine={mine}
      emptyMessage="No note on this section this month."
    />
  );

  return (
    <ReportShell
      ctx={ctx}
      active={category.key}
      path={`/reporting/${category.slug}`}
      title={category.label}
      tagline={`${category.tagline} · ${ctx.month.label}`}
      platforms={
        category.key === "social_media"
          ? { chosen: figures.platform, all: figures.platforms }
          : undefined
      }
      actions={
        <>
          <PublishBadge
            kind={ctx.workspace.kind}
            publishedAt={figures.data.period?.published_at ?? null}
            show={ctx.showDraftState}
          />
          {ctx.canEdit && category.entry ? (
            <Link
              href={reportHref(`/reporting/enter/${category.slug}`, ctx)}
              className={buttonClasses("secondary", "sm")}
            >
              Enter data
            </Link>
          ) : null}
        </>
      }
    >
      {noteOnTop ? <div className="mb-6">{strategistNote}</div> : null}

      {!ctx.monthPublished ? (
        // A month that is not out yet, reached by URL or by the picker's
        // own arrow since decision 10 put it there. Saying the section
        // "wasn't part of this month's report" would be a lie — it may be
        // full of figures that are simply not theirs yet. Same wording as
        // the Overview's, from the same component.
        <MonthBeingPrepared monthLabel={ctx.month.label} />
      ) : empty ? (
        <Card>
          <SectionTitle>Nothing for {ctx.month.label}</SectionTitle>
          <p className="text-body text-ink/70">
            {ctx.canEdit
              ? "No figures have been entered for this section yet."
              : "This section wasn't part of this month's report."}
          </p>
        </Card>
      ) : (
        <>
          {/* Four across where there are four — the Offers row, which the
              mockup draws as one line of four and which came out as three
              and a card on its own underneath. Written out rather than
              built from a variable, because Tailwind reads the class
              names out of the source. */}
          <div
            className={`grid gap-4 sm:grid-cols-2 ${
              headline.length === 4 ? "xl:grid-cols-4" : "lg:grid-cols-3"
            }`}
          >
            {headline.map((metric, index) => (
              <KpiCard
                key={metric.key}
                label={metric.label}
                // One mark per METRIC, falling back to the category's
                // where a metric has none of its own (Dom, 30 October).
                // The first pass gave all six cards the category glyph;
                // the mockups give the Social Media row people, person-
                // plus, heart, bars and pointer, which is both the
                // approved drawing and the more useful one. The tint
                // still rotates by position, so a row reads as a set.
                icon={{
                  name: metricIcon(metric.key, CATEGORY_ICONS[category.key]),
                  tone: toneFor(index),
                }}
                value={figures.figure(metric.key)}
                previous={figures.previousFigure(metric.key)}
                unit={metric.unit}
                goodDirection={metric.good_direction}
                currency={ctx.workspace.currency}
                previousLabel={previousLabel}
                history={history.get(metric.key)}
              />
            ))}
          </div>

          {trendSpecs.length > 0 ? (
            // Three across where there are three, as the mockup draws
            // them, rather than two and a hole beside the third. **Two
            // across where there are four** (18 November), rather than
            // three and one on its own at a third of the width: YouTube
            // grew a fourth chart when views and impressions were split
            // apart, and the orphan read as something half-loaded. Four
            // in a square is also the bigger drawing, which a line of
            // twelve monthly points wants. Written out because a
            // Tailwind class cannot be built from a variable at runtime.
            <div
              className={`mt-6 grid gap-6 ${
                trendSpecs.length === 4 || trendSpecs.length < 3
                  ? "lg:grid-cols-2"
                  : "lg:grid-cols-3"
              }`}
            >
              {trendSpecs.map((spec) => (
                <TrendPanel
                  key={spec.id}
                  spec={spec}
                  history={history}
                  // The whole span; the panel takes the tail its own
                  // spec asks for, so the labels and the points can never
                  // be sliced apart.
                  months={axis}
                  currency={ctx.workspace.currency}
                  columns={trendSpecs.length === 4 || trendSpecs.length < 3 ? 2 : 3}
                  target={
                    spec.targetFor ? (chartTargets.get(`${spec.targetFor}|`) ?? null) : null
                  }
                />
              ))}
            </div>
          ) : null}

          {category.key === "leads_conversions" ? (
            <div className="mt-6 grid gap-6 lg:grid-cols-2">
              <Card>
                <SectionTitle icon={<IconCircle name="chart" tone="sky" />} aside={ctx.month.label}>
                  Where the leads came from
                </SectionTitle>
                {/* **`colourByCategory`, as on the Overview** (Dom, 14
                    November: the same chart was the palette there and all
                    navy here). The sources are the identities, and one
                    chart drawn two ways on two pages reads as two charts. */}
                <BarChart
                  data={leadsBySource(figures)}
                  colourByCategory
                  caption="New leads this month, by source."
                />
              </Card>

              {/* Nina, 16 November: "a funnel (leads → calls booked →
                  held → won)". Beside the sources rather than under
                  them, because the two answer one question between
                  them — where the month's people came from, and how
                  far they got. */}
              <Card>
                <SectionTitle icon={<IconCircle name="leads" tone="orange" />} aside={ctx.month.label}>
                  How far they got
                </SectionTitle>
                <div className="mt-4">
                  <FunnelChart stages={callFunnel(figures)} />
                </div>
                <p className="mt-3 text-caption text-ink/55">
                  Each step is the people who came through the one above it. Won is the
                  calls that ended in a sale, which is not the same as new clients —
                  somebody can buy without ever being on a call.
                </p>
              </Card>
            </div>
          ) : null}

          {category.key === "offers" ? (
            <>
              <div className="mt-6 grid gap-6 lg:grid-cols-2">
                <Card>
                  <SectionTitle icon={<IconCircle name="revenue" tone="gold" />} aside={ctx.month.label}>
                    Where the money came from
                  </SectionTitle>
                  {/* **One slice per offer and one for the rest**, so
                      the donut totals the month's revenue rather than
                      the offers' share of it. §5.10: everything not
                      linked to an offer is one "bespoke work" slice
                      with its count, because an agency has dozens of
                      bespoke clients and a slice each would turn a
                      chart about offers into a client list. */}
                  <DonutChart
                    slices={revenueByOffer(figures, ctx.workspace.currency, ctx.month.month)}
                    total={figures.results.financials_total_revenue ?? null}
                    totalDisplay={formatValue(
                      figures.results.financials_total_revenue ?? null,
                      "currency",
                      ctx.workspace.currency,
                    )}
                    totalLabel="Total revenue"
                    emptyMessage="No money entered for this month yet."
                  />
                </Card>
                {/* The whole panel goes when a client does not track
                    hours (Nina, 3 November). A bar chart of one figure
                    divided by a figure nobody entered is a chart of
                    nothing, and this one carries the target hourly rate
                    line as well. */}
                {ctx.workspace.track_offer_hours ? (
                <Card>
                  <SectionTitle
                    icon={<IconCircle name="target" tone="sky" />}
                    aside="(revenue − other direct costs) ÷ hours"
                  >
                    Effective hourly rate
                  </SectionTitle>
                  <BarChart
                    data={hourlyRateByOffer(figures, ctx.workspace.currency)}
                    // The categories ARE the identities here, and the
                    // donut beside it is already using the same five
                    // hues for the same offers. Each bar carries its
                    // offer's index rather than its own, so the sort
                    // does not repaint them.
                    colourByCategory
                    target={ctx.workspace.target_hourly_rate}
                    targetLabel={
                      ctx.workspace.target_hourly_rate === null
                        ? undefined
                        : `Target ${formatValue(
                            ctx.workspace.target_hourly_rate,
                            "currency",
                            ctx.workspace.currency,
                          )} an hour`
                    }
                    caption="What an hour of each offer is actually worth. Labour cost is not deducted."
                  />
                </Card>
                ) : null}
              </div>

              {/* **A card per offer, in place of the table** (Phase 4, the
                  approved mockup). Up to three across, which is what the
                  cards hold at — the mockup draws four at its own wider
                  page. Same figures, same `calculateOffer`; what changed
                  is that the margin is a ring the size of the thing being
                  judged rather than the fourth of six columns. */}
              <div
                className={`mt-6 grid gap-4 sm:grid-cols-2 ${
                  offerRows.length >= 4 ? "xl:grid-cols-4" : "lg:grid-cols-3"
                }`}
              >
                {offerRows.map(({ offer, results }, index) => (
                  <OfferCard
                    key={offer.id}
                    name={offer.name}
                    pricingModel={offer.pricingModel}
                    price={offer.price}
                    unitsSold={offer.unitsSold}
                    revenue={offer.revenue}
                    hoursSpent={offer.hoursSpent}
                    margin={results.offers_margin}
                    hourlyRate={results.offers_effective_hourly_rate}
                    trackHours={ctx.workspace.track_offer_hours}
                    targetHourlyRate={ctx.workspace.target_hourly_rate}
                    currency={ctx.workspace.currency}
                    tone={toneFor(index)}
                  />
                ))}
              </div>

              {STAGE_3 && offerRows.length > 0 ? (
                <Card className="mt-6">
                  <SectionTitle
                    icon={<IconCircle name="revenue" tone="orange" />}
                    aside="Last 6 months"
                  >
                    Revenue by offer
                  </SectionTitle>
                  {/* Grouped bars, not lines. Lines would need one legible
                      ink per offer and there are three (see
                      `charts/palette.ts`); a bar is a fill, so the
                      five-hue palette applies and each offer keeps the
                      colour it has in the donut above. */}
                  <GroupedBarChart
                    series={offerRows.map(({ offer }) => ({
                      label: offer.name,
                      points:
                        offerHistory.get(offer.id) ?? offerMonths.map(() => null),
                    }))}
                    months={offerMonths.map(shortMonthLabel)}
                    unit="currency"
                    currency={ctx.workspace.currency}
                    colours="entities"
                    caption="What each offer earned, month by month. A month with nothing entered leaves a space."
                    emptyMessage="Two months of figures are needed before there is a comparison to draw."
                  />
                </Card>
              ) : null}
            </>
          ) : null}

          {category.key === "ads" ? <CampaignTable ctx={ctx} figures={figures} /> : null}

          {category.key === "funnels" ? (
            <>
              <FunnelSummary
                funnels={figures.funnelRows}
                currency={ctx.workspace.currency}
              />
              <FunnelSections
                funnels={figures.funnelRows}
                years={funnelYears}
                currency={ctx.workspace.currency}
              />
            </>
          ) : null}

          {category.key === "leads_conversions" ? (
            <CallWinsTable ctx={ctx} figures={figures} />
          ) : null}

          {category.key === "leads_conversions"
            ? (() => {
                // **The price comes off the chosen offer, never a second
                // copy of it** (Dom, 4 November). On a published month the
                // offer's name is the frozen one, because `figures.data`
                // is the carried snapshot — the price is not frozen, the
                // same as every other figure the Offers page reads.
                const offer =
                  figures.data.entities.find(
                    (e) => e.id === ctx.workspace.potential_revenue_offer_id,
                  ) ?? null;
                return (
                  <PotentialRevenue
                    price={offer?.price ?? null}
                    offerName={offer?.name ?? null}
                    leads={figures.figure("leads_conversions_total_leads")}
                    leadToClientRate={figures.figure(
                      "leads_conversions_lead_to_client_rate",
                    )}
                    currency={ctx.workspace.currency}
                  />
                );
              })()
            : null}

          {topPosts.length > 0 && figures.platform ? (
            <TopPostsReport
              posts={topPosts}
              platformName={figures.platform.name}
              platformKind={platformKind}
              showPlatform={figures.platforms.length > 1}
            />
          ) : null}

          {topItems ? (
            <TopItemsReport thisMonth={topItems.thisMonth} history={topItems.history} />
          ) : null}

          {category.key === "financials"
            ? (() => {
                // **What the rest of the year is forecast at** — the one
                // place `Carried.forecastAhead` is read, and the only
                // forward-looking figure on the report. Nothing is
                // generated: a month is on this list because somebody
                // typed a figure into the forecast grid for it.
                const ahead = forecastAhead(figures, ctx.month.month, ctx.workspace.currency);
                if (ahead.length === 0) return null;
                const total = ahead.reduce((t, row) => t + (row.value ?? 0), 0);
                return (
                  <Card className="mt-6">
                    <SectionTitle
                      icon={<IconCircle name="revenue" tone="sky" />}
                      aside={formatValue(total, "currency", ctx.workspace.currency)}
                    >
                      Still expected this year
                    </SectionTitle>
                    <BarChart
                      data={ahead}
                      caption={
                        figures.carried
                          ? "What the forecast said when this month was published."
                          : "What the forecast says for the months after this one."
                      }
                    />
                  </Card>
                );
              })()
            : null}

          {/* **"Where the money came from" lives on Offers** (Dom, 13
              November), which is where the brief always put it: one
              slice per offer and one for the rest, totalling the month.
              It was here for half a day because the Offers donut was
              drawing typed revenue and the two would have disagreed. */}
          {category.key === "financials" ? (
            <Card className="mt-6">
              <SectionTitle icon={<IconCircle name="calculator" tone="blush" />} aside={ctx.month.label}>
                Where the money went
              </SectionTitle>
              <DonutChart
                slices={costBreakdown(figures, ctx.workspace.currency)}
                total={figures.results.financials_total_costs ?? null}
                totalDisplay={formatValue(
                  figures.results.financials_total_costs ?? null,
                  "currency",
                  ctx.workspace.currency,
                )}
                totalLabel="Total costs"
                emptyMessage="No costs entered for this month yet."
              />
            </Card>
          ) : null}

          {/* **Confirmed recurring revenue, four months of it** (Nina,
              15 November). It replaces the MRR figure, which was this
              month's recurring total and told nobody whether the
              retainers were still there in February. Only rows marked
              recurring count: a one-off pencilled into January is a
              hope, not cover. */}
          {category.key === "financials" ? (
            <Card className="mt-6">
              <SectionTitle
                icon={<IconCircle name="revenue" tone="gold" />}
                aside="This month and the next three"
              >
                Confirmed recurring revenue
              </SectionTitle>
              <BarChart
                data={confirmedRecurringAhead(figures, ctx.month.month, ctx.workspace.currency)}
                caption="What your retainers and subscriptions already commit to, month by month. The current month shows what has landed once any of it has."
              />
            </Card>
          ) : null}

          {rest.length > 0 ? (
            <Card className="mt-6">
              {/* **Nina, 29 October: these carry their direction too.** It
                  was the one gap of the four where a previous figure
                  existed and simply was not drawn, so it was a choice
                  rather than a fact.

                  The month compared against is said once, in the aside,
                  rather than "vs. August" on each of a dozen rows. */}
              {/* The disc is on every other panel title in the report, so
                  this one looked like an omission rather than a choice
                  (Nina, 30 October). It is the shared overflow panel, so
                  this puts one on every category page and not only on
                  Offers, which is the consistency being asked for. */}
              {/* A ruled sheet rather than the pen it wore on 30 October.
                  The pen is the strategist's note, which from 1 November
                  has one — and the two panels sit one above the other on
                  every category page, so the same glyph twice in a column
                  said the two were the same kind of thing. This one is a
                  page of figures. */}
              <SectionTitle
                icon={<IconCircle name="financials" tone="gold" />}
                aside={
                  previousLabel && anythingToCompare ? `vs. ${previousLabel}` : undefined
                }
              >
                Everything else this month
              </SectionTitle>
              <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
                {rest.map((metric) => {
                  const change = monthOnMonthChange(
                    figures.figure(metric.key),
                    figures.previousFigure(metric.key),
                  );
                  const changeText = formatChange(change);
                  // The same tone map the cards use, from the same place,
                  // so a figure cannot be green here and red there.
                  const tone = changeTone(change, metric.good_direction);

                  return (
                    <div
                      key={metric.key}
                      className="flex items-baseline justify-between gap-4 border-b border-ink/8 pb-3"
                    >
                      <dt className="text-small text-ink/70">{metric.label}</dt>
                      <dd className="text-right">
                        <span className="block font-num text-body text-ink">
                          {formatValue(
                            figures.figure(metric.key),
                            metric.unit,
                            ctx.workspace.currency,
                          )}
                        </span>
                        {changeText && previousLabel ? (
                          <span
                            className={`block text-caption font-medium ${
                              CHANGE_TONE_CLASS[tone ?? "neutral"]
                            }`}
                          >
                            {changeText}
                          </span>
                        ) : null}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            </Card>
          ) : null}
        </>
      )}

      {/* **The one export in the product** (§11, and Nina's exception of
          11 November), here on the report because it is the client's
          own money and this is the page they open. At the end of the
          page rather than between two cards: it is what you do after
          reading, not something to read past. RLS decides what is in
          it — their published months, and a draft one is not in the
          rows. */}
      {category.key === "financials" ? (
        <p className="mt-6 text-small text-ink/70">
          <a
            href={`/reporting/export/financials?workspace=${ctx.workspace.id}&month=${ctx.month.month}${
              ctx.previewAs ? "&preview=1" : ""
            }`}
            className="text-ink underline underline-offset-2"
          >
            Download {ctx.month.month.slice(0, 4)} as a CSV
          </a>{" "}
          — what came in, what you expect and what it cost, month by month.
        </p>
      ) : null}

      {/* **Not on a month this reader cannot see.** The page above says
          "being prepared" to a client whose month is not out yet, and
          the year grid underneath it was still listing the figures —
          and, on a per-row page like Funnels, naming their funnels.
          Same gate as the report body: `monthPublished` is "this reader
          may see this month", always true for an editor. */}
      {ctx.monthPublished ? (
        <>
          {/* **Financials gets two** (Nina, 16 November): revenue, costs,
              profit and the margin are the four lines a P&L is read for,
              and in one table of fifteen rows they were four among
              eleven. Everything else — the cost buckets included — stays
              in the table underneath. */}
          <YearTable
            rows={splitYearRows(category.key, yearRows).headline}
            year={Number(ctx.month.month.slice(0, 4))}
            currency={ctx.workspace.currency}
            currentMonthIndex={currentMonthIndex}
            title="Your year — revenue, costs and profit"
            tone="gold"
          />
          <YearTable
            rows={splitYearRows(category.key, yearRows).rest}
            year={Number(ctx.month.month.slice(0, 4))}
            currency={ctx.workspace.currency}
            currentMonthIndex={currentMonthIndex}
          />
        </>
      ) : null}

      {noteOnTop ? null : <div className="mt-6">{strategistNote}</div>}
    </ReportShell>
  );
}

/**
 * Each campaign this month, and the totals under them (§5.7).
 *
 * The totals row is the point of the table as much as the rows are: spend
 * and leads are sums, and **cost per lead is not** — it counts lead and
 * sales campaigns only, so a reader who divides the two columns in their
 * head gets a different number. The footnote says which, rather than
 * leaving somebody to wonder whether the arithmetic is broken.
 *
 * Reach is shown per campaign and deliberately not summed (§10.2: the same
 * overlap problem as post reach — one person seeing three campaigns is
 * three rows and one human being).
 */
