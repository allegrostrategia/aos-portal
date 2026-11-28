import type { Metadata } from "next";
import Link from "next/link";

import { KpiCard } from "@/components/reporting/kpi-card";
import { PublishControl, StrategistNotes } from "@/components/reporting/notes";
import { MonthBeingPrepared } from "@/components/reporting/month-holding";
import { Objectives } from "@/components/reporting/objectives";
import { Reflection } from "@/components/reporting/reflection";
import { ClientReplies } from "@/components/reporting/replies";
import { BarChart } from "@/components/reporting/charts/bar-chart";
import { IconCircle, toneFor } from "@/components/reporting/icons";
import { leadsBySource } from "@/lib/reporting/chart-data";
import { overviewPanels } from "@/lib/reporting/overview-panels";
import { getBenchmarks, getTargets } from "@/lib/reporting/queries";
import { getFigureHistory } from "@/lib/reporting/figure-history";
import { buildYearRows, calendarYear } from "@/lib/reporting/year-table";
import { YearTable } from "@/components/reporting/year-rows";
import { TrendPanel } from "@/components/reporting/trend-panel";
import { TREND_CHARTS, trendMetricKeys, trendMonthsNeeded } from "@/lib/reporting/trends";
import { lightFor } from "@/lib/reporting/lights";
import { monthIsLocked } from "@/lib/reporting/locked";
import { unpublishWarning } from "@/lib/reporting/unpublish-warning";
import { publishWarning } from "@/lib/reporting/publish-warning";
import { draftMonthsBefore } from "@/lib/reporting/carried-build";
import { getPublishedMonths } from "@/lib/reporting/queries";
import { FOCUS_TAG, PANELS } from "@/lib/reporting/highlights";
import { ButtonLink, buttonClasses } from "@/components/ui/button";
import { TARGET_TONE_FILL, formatValue, targetTone } from "@/lib/reporting/format";
import { PublishBadge, ReportShell } from "@/components/reporting/report-shell";
import { Card, Eyebrow, SectionTitle } from "@/components/ui/card";
import {
  ENTRY_CATEGORIES,
  STAGE_3,
  STAGE_5,
  categoryByKey,
} from "@/lib/reporting/categories";
import { reportHref, resolveReportContext } from "@/lib/reporting/context";
import { categoryShown, shownCategories, shownCharts, shownMetrics } from "@/lib/reporting/shown";
import { categoryCompletion, getMonthFigures } from "@/lib/reporting/month-figures";
import { monthLabel, monthsEndingAt, shortMonthLabel } from "@/lib/reporting/months";
import { OVERVIEW_KPIS } from "@/lib/reporting/overview";
import { platformCardLabel, platformOrdered } from "@/lib/reporting/platform-metrics";

export const metadata: Metadata = {
  title: "Monthly Report — aOS",
};

/**
 * The Overview (§5.1) — the report a client opens.
 *
 * Stage 2 draws the six KPI cards, the strategist's note, and, for the team,
 * what is still to fill in and the publish control. §11.3 owns the rest of
 * the mockup: the "Look at these first" panel, the target bars and the
 * charts all need targets, benchmarks and twelve months of history, which is
 * the next stage's work rather than a thinner version of it now.
 */
export default async function ReportingOverviewPage({
  searchParams,
}: PageProps<"/reporting">) {
  const search = await searchParams;
  const ctx = await resolveReportContext({
    workspace: typeof search.workspace === "string" ? search.workspace : undefined,
    month: typeof search.month === "string" ? search.month : undefined,
  });

  // **Decision 10: a month that is not out yet is a holding screen, and
  // only that.** Before the figures are fetched, so a draft is not even
  // read on the way to not being shown.
  if (!ctx.monthPublished) {
    return (
      <ReportShell
        ctx={ctx}
        active="overview"
        path="/reporting"
        title="Monthly Report"
        tagline={ctx.month.label}
      >
        <MonthBeingPrepared monthLabel={ctx.month.label} />
      </ReportShell>
    );
  }

  const figures = await getMonthFigures(ctx);
  // On a published month, the month it was compared against comes from
  // the snapshot too. `ctx.month.previous` is the previous month the
  // VIEWER can see, and a client sees published ones only — so without
  // this, unpublishing July turns "vs. July" into "No month to compare"
  // on an August that still holds July's figures.
  const comparedWith = figures.carried?.previousMonth ?? ctx.month.previous;
  const previousLabel = comparedWith ? monthLabel(comparedWith).split(" ")[0] : null;

  const overviewNotes = figures.data.notes.filter(
    (n) => n.note_type === "strategist" && n.category === null,
  );
  const mine = overviewNotes.find((n) => n.author_id === ctx.reportUser.id) ?? null;

  const objectives = figures.data.notes.filter((n) => n.note_type === "objective");
  // Oldest first: a thread read newest-first stops being a conversation.
  // `getMonthData` already orders by created_at, so this only selects.
  const replies = figures.data.notes.filter((n) => n.note_type === "client_reply");

  // The reply box is the client's, on a month they can actually read. The
  // team reads the thread and answers in the note above it (§8: the client
  // reply is theirs; "Notes from your strategist" is Nina's half).
  const canReply =
    !ctx.canEdit && ctx.workspace.kind === "retainer" && ctx.monthPublished;

  const period = figures.data.period ?? null;

  // A published month is read-only for everyone (Dom, 7 Oct 2026), so the
  // note and the objectives render as the client reads them. `canWrite` is
  // the switch those components already have for "removed, not hidden" —
  // §13's rule — which is why the lock reuses it rather than greying out a
  // textarea the client's own view never had.
  const locked = monthIsLocked(ctx.workspace, period?.published_at);
  // A member reporting on themselves is not "this client" — there is
  // nobody else in the conversation (Dom, 9 Oct).
  const selfServe = ctx.workspace.kind !== "retainer";
  // Stage 5's additions sit on a screen clients already open, so each
  // one asks the switch rather than relying on having no route.
  const stage5 = STAGE_5 && selfServe;

  // What taking this month back to draft would do to the months after it.
  // Only worth asking where somebody can actually do it; a client's page
  // should not spend a query on a button they will never see.
  const laterPublished = ctx.canPublish
    ? (await getPublishedMonths(ctx.workspace.id)).filter((m) => m > ctx.month.month)
    : [];
  const takingItBackWarning = unpublishWarning(
    laterPublished,
    figures.data.values.size > 0,
  );

  // Only worth asking before a month goes out, and only of the person who
  // can send it. An earlier draft would be frozen into this month's
  // snapshot, and finishing it afterwards would not undo that.
  const outOfOrderWarning =
    ctx.canPublish && !period?.published_at
      ? publishWarning(
          await draftMonthsBefore(ctx.workspace.id, ctx.month.month),
          ctx.month.month,
        )
      : null;

  // §7's bar: up to five targets, in the metric list's own order so the
  // same five stay in the same places month to month.
  // On a published month these come from the snapshot too (decision 2):
  // "New clients is at 40% of your target" is a sentence in the client's
  // own report, and a standing target or a benchmark belongs to no month,
  // so the published-month lock cannot reach either. This is what closes
  // those two holes.
  const [liveTargets, liveBenchmarks] = await Promise.all([
    getTargets(ctx.workspace.id, ctx.month.month),
    getBenchmarks(ctx.workspace.id),
  ]);
  const targets = figures.carried
    ? new Map(Object.entries(figures.carried.targets))
    : liveTargets;
  const benchmarks = figures.carried
    ? new Map(Object.entries(figures.carried.benchmarks))
    : liveBenchmarks;
  /**
   * Twelve months behind this one, for the sparklines and the trend chart.
   *
   * **Stage 3, so it asks the switch before it asks the database.** The
   * Overview is a screen a client already opens, and an unflagged query
   * would be a Stage 3 round trip on every Stage 2 page view even with
   * nothing drawn from it.
   *
   * Computed, not read: Revenue, Profit and Total leads
   * are `calc` metrics with no row in `report_values` to read, so three of
   * the six cards and the whole chart would have been permanently blank.
   * It loads their inputs and runs the page's own `calculate()` per month.
   */
  // **A chart is a section's figure too** (27 November). This one is
  // Revenue and Profit, which are Financials — so a client who does not
  // get Financials was still shown their revenue as a line, under a
  // heading, on the page the section was meant to be absent from.
  const trendSpecs = STAGE_3
    ? shownCharts(TREND_CHARTS.overview ?? [], figures.metrics, ctx.workspace)
    : [];
  const historyMonths = STAGE_3
    ? monthsEndingAt(ctx.month.month, Math.max(12, trendMonthsNeeded("overview")))
    : [];
  const historyKeys = STAGE_3
    ? [...new Set([...OVERVIEW_KPIS.map((k) => k.metricKey), ...trendMetricKeys("overview")])]
    : [];
  const history = STAGE_3
    ? await getFigureHistory({
        workspaceId: ctx.workspace.id,
        months: historyMonths,
        metricKeys: historyKeys,
        metrics: figures.metrics,
        // The main platform's, which is whose figures the Overview shows.
        platformKind: figures.platformKind,
      })
    : new Map<string, (number | null)[]>();
  /**
   * The Overview's year: the six headline figures it already shows,
   * January to December (Nina, 15 November). Its own read, because the
   * trend history ends at the month being read and runs backwards —
   * for a March report that holds last October and none of the summer.
   */
  const yearMonths = calendarYear(ctx.month.month);
  // In the main platform's words: "Subscribers at month end" on a
  // channel, "Followers at month end" everywhere else (§5.2).
  const mainKind = figures.platformKind;
  // **Only the sections they get** (27 November). The six headline
  // figures come from five categories, and until today the grid listed
  // all six whatever was turned off — a Followers row, for the whole
  // year, under a report with no Social Media in it.
  const yearMetrics = platformOrdered(
    shownMetrics(
      OVERVIEW_KPIS.map((kpi) =>
        figures.metrics.find((m) => m.key === kpi.metricKey),
      ).filter((m): m is NonNullable<typeof m> => !!m),
      ctx.workspace,
    ),
    mainKind,
  );
  const yearRows = buildYearRows(
    yearMetrics,
    await getFigureHistory({
      workspaceId: ctx.workspace.id,
      months: yearMonths,
      metricKeys: yearMetrics.map((m) => m.key),
      metrics: figures.metrics,
      platformKind: mainKind,
    }),
  );

  const axis = historyMonths.map(shortMonthLabel);

  // §7's two panels. Every word in them is Nina's, from one file, and
  // built by one function so the printed report says the same.
  const panels = overviewPanels({ ctx, figures, targets });

  /**
   * Whether a figure's label has to name its platform.
   *
   * One platform is the normal case and reads as it always did; with
   * two or more, "Posts published on LinkedIn" is the only way a reader
   * knows whose news it is. The panels work this out for themselves —
   * this is the target bars' copy of the same question.
   */
  const named = figures.platforms.length > 1;

  /**
   * **A target on a hidden section is not a bar** (27 November).
   *
   * A target set before a section was turned off still has its row in
   * `report_targets` — nothing is deleted here either — so the bars had
   * to be asked the question the tiles were already asking. "Ad spend is
   * at 60% of target" under a report with no Ads page was the clearest
   * version of it.
   */
  const targetable = shownMetrics(figures.metrics, ctx.workspace);

  const targetRows = [
    ...targetable
      .filter((metric) => targets.has(`${metric.key}|`))
      .map((metric) => ({
        key: metric.key,
        metric,
        label: metric.label,
        target: targets.get(`${metric.key}|`) as number,
        value: figures.figure(metric.key),
      })),
    ...targetable
      .filter((metric) => metric.entity_type === "social_platform")
      .flatMap((metric) =>
        figures.byPlatform
          .filter(({ platform }) => targets.has(`${metric.key}|${platform.id}`))
          .map(({ platform, figure }) => ({
            key: `${metric.key}|${platform.id}`,
            metric,
            label: named ? `${metric.label} on ${platform.name}` : metric.label,
            target: targets.get(`${metric.key}|${platform.id}`) as number,
            value: figure(metric.key),
          })),
      ),
  ]
    .filter((row) => row.value !== null)
    .slice(0, 5);

  // §5.1's own chart. Drawn from the figures, never from its own sums.
  const leads = categoryShown(ctx.workspace, "leads_conversions")
    ? leadsBySource(figures)
    : [];

  const leadsCard =
    ctx.monthPublished && leads.length > 0 ? (
      <Card>
        {/* No month aside here: in the client's narrow column the title
            wraps into it, and the month is already in the page header and
            on the picker. The Leads page keeps it — the card is full width
            there and it has room. */}
        <SectionTitle icon={<IconCircle name="chart" tone="sky" />}>
          Where the leads came from
        </SectionTitle>
        {/* `colourByCategory`: the sources ARE the identities here, and the
            same five colours carry them in the mockups' donut too. */}
        <BarChart data={leads} colourByCategory caption="New leads this month, by source." />
      </Card>
    ) : null;

  /**
   * What sits beside the written half of the page.
   *
   * An editor's column holds the two things only they see. **A client's held
   * nothing at all**, so the notes, objectives and replies sat at two
   * thirds width with an empty third beside them (Dom, 5 Oct). The chart
   * moves in there rather than the prose stretching across: a note card at
   * 1300px is a worse read than one at 850, so widening it would have
   * traded one problem for another.
   *
   * Null when there is neither — a client on a month with no lead figures.
   * The grid then collapses to one column held to a readable measure, which
   * looks deliberate rather than like a column that failed to load.
   */
  const sidebar = ctx.canEdit ? (
    <>
      <StillToFill ctx={ctx} figures={figures} />
      {ctx.canPublish && ctx.workspace.kind === "retainer" ? (
        <PublishControl
          workspaceId={ctx.workspace.id}
          month={ctx.month.month}
          monthLabel={ctx.month.label}
          publishedAt={period?.published_at ?? null}
          emailSentAt={period?.email_sent_at ?? null}
          emailError={period?.email_error ?? null}
          emailTo={period?.email_to ?? null}
          unpublishWarning={takingItBackWarning}
          publishWarning={outOfOrderWarning}
        />
      ) : null}
    </>
  ) : (
    leadsCard
  );

  const anyFigures = figures.data.values.size > 0;

  return (
    <ReportShell
      ctx={ctx}
      active="overview"
      path="/reporting"
      title="Monthly Report"
      tagline={ctx.month.label}
      actions={
        <>
          <PublishBadge
            kind={ctx.workspace.kind}
            publishedAt={figures.data.period?.published_at ?? null}
            show={ctx.showDraftState}
          />
          {/* **The whole month as a document** (§11): the browser's own
              print-to-PDF of a clean page, the same answer the SOP
              export gave. Offered on a month there is something to
              print — not on one that is still being prepared, where it
              would hand a client a PDF of a holding card. */}
          {ctx.monthPublished || ctx.canEdit ? (
            <Link
              href={reportHref("/reporting/print", ctx)}
              className={buttonClasses("secondary", "sm")}
            >
              Save as PDF
            </Link>
          ) : null}
        </>
      }
    >
      {!anyFigures ? (
        <Card className="mb-6">
          <SectionTitle>Nothing in yet for {ctx.month.label}</SectionTitle>
          <p className="text-body text-ink/70">
            {ctx.canEdit
              ? "Start with whichever section you have the numbers for — nothing has to be done in order."
              : "Your Allegro team are still putting this month together."}
          </p>
        </Card>
      ) : null}

      <section aria-label="This month at a glance">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {OVERVIEW_KPIS.map((kpi, index) => {
            const metric = figures.byKey.get(kpi.metricKey);
            if (!metric) return null;
            const category = categoryByKey(kpi.category);
            if (!categoryShown(ctx.workspace, kpi.category)) return null;

            return (
              <KpiCard
                key={kpi.metricKey}
                label={platformCardLabel(kpi.metricKey, mainKind, kpi.label)}
                // **The main platform, named, never a sum** (Nina via
                // Dom, 11 November). Followers added across Instagram,
                // LinkedIn and TikTok counts the same person up to three
                // times, which is the mistake §10.1 already refuses for
                // reach. Only said when there is more than one platform:
                // "on Instagram" under a card on a client who has only
                // Instagram is a caption about nothing.
                whose={
                  metric.entity_type === "social_platform" && figures.platforms.length > 1
                    ? (figures.platform?.name ?? null)
                    : null
                }
                // The tint rotates across the row rather than each card
                // choosing, which is what makes six of them read as a set.
                icon={{ name: kpi.icon, tone: toneFor(index) }}
                value={figures.figure(kpi.metricKey)}
                previous={figures.previousFigure(kpi.metricKey)}
                unit={metric.unit}
                goodDirection={metric.good_direction}
                currency={ctx.workspace.currency}
                previousLabel={previousLabel}
                history={history.get(kpi.metricKey)}
                href={
                  category && category.stage <= 2
                    ? reportHref(`/reporting/${category.slug}`, ctx)
                    : undefined
                }
                light={STAGE_3 ? lightFor({
                  value: figures.figure(kpi.metricKey),
                  target: targets.get(`${kpi.metricKey}|`),
                  benchmark: benchmarks.get(kpi.metricKey),
                  lastMonth: figures.previousFigure(kpi.metricKey),
                  goodDirection: metric.good_direction,
                }) : null}
              />
            );
          })}
        </div>
      </section>

      {trendSpecs.length > 0 ? (
        <div className="mt-8 grid gap-6">
          {trendSpecs.map((spec) => (
            <TrendPanel
              key={spec.id}
              spec={spec}
              history={history}
              months={axis}
              currency={ctx.workspace.currency}
              target={spec.targetFor ? (targets.get(`${spec.targetFor}|`) ?? null) : null}
            />
          ))}
        </div>
      ) : null}

      {STAGE_3 && (panels.attention.length > 0 || panels.wins.length > 0) ? (
        <div className="mt-8 grid gap-6 lg:grid-cols-2">
          {panels.attention.length > 0 ? (
            <Card>
              <SectionTitle icon={<IconCircle name="target" tone="blush" />}>
                {PANELS.attention}
              </SectionTitle>
              {/* The tag, not a tail on every sentence (Nina, 28 October).
                  Its own line above the sentence rather than beside it:
                  inline, it pushed the first words of a two-line item into
                  a ragged second column on a phone. */}
              <ul className="flex flex-col gap-3">
                {panels.attention.map((item) => (
                  <li key={item.text} className="text-body text-ink/80">
                    {/* Coral, not grey (Nina, 30 Oct): the tag is the one
                        thing marking these three as the ones to read first,
                        and a grey pill read as furniture. Ink on it is
                        9.3:1, so the colour is decoration over a label that
                        already says what it is. */}
                    <span className="mb-1 inline-block rounded-full bg-blush/60 px-2.5 py-0.5 text-caption font-medium uppercase tracking-wide text-ink/75">
                      {FOCUS_TAG}
                    </span>
                    <br />
                    {item.text}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          {panels.wins.length > 0 ? (
            <Card>
              <SectionTitle icon={<IconCircle name="star" tone="gold" />}>
                {PANELS.wins}
              </SectionTitle>
              <ul className="flex flex-col gap-2.5">
                {panels.wins.map((item) => (
                  <li key={item.text} className="text-body text-ink/80">
                    {item.text}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      ) : null}

      {STAGE_3 && targetRows.length > 0 ? (
        <Card className="mt-8">
          <SectionTitle
            icon={<IconCircle name="target" tone="orange" />}
            aside={
              ctx.canEdit ? (
                <Link
                  href={reportHref("/reporting/targets", ctx)}
                  className={buttonClasses("secondary", "sm")}
                >
                  Set targets
                </Link>
              ) : undefined
            }
          >
            How this month is going
          </SectionTitle>
          <ul className="mt-1 flex flex-col gap-4">
            {targetRows.map(({ key, metric, label, target, value }) => {
              const share = target > 0 ? ((value ?? 0) / target) * 100 : 0;
              // Four steps rather than two (the mockups): met, close,
              // halfway, far. The percentage is printed beside the bar, so
              // the colour is a second reading of it and never the only one.
              const tone = targetTone(value, target, metric.good_direction);
              return (
                <li key={key}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-small text-ink">{label}</span>
                    <span className="font-num text-small text-ink/70">
                      {formatValue(value, metric.unit, ctx.workspace.currency)} of{" "}
                      {formatValue(target, metric.unit, ctx.workspace.currency)}
                      <span className="ml-2 text-ink/50">{Math.round(share)}%</span>
                    </span>
                  </div>
                  <div className="relative mt-1.5 h-3">
                    <div
                      aria-hidden
                      className="absolute inset-0 rounded-full"
                      style={{ background: "var(--aos-cream-deep)" }}
                    />
                    <div
                      aria-hidden
                      className="absolute inset-y-0 left-0 rounded-full"
                      style={{
                        width: `${Math.min(100, Math.max(0, share))}%`,
                        background: TARGET_TONE_FILL[tone],
                        boxShadow: "inset 0 0 0 1px color-mix(in oklab, var(--aos-ink) 14%, transparent)",
                      }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : STAGE_3 && ctx.canEdit ? (
        <Card className="mt-8">
          <SectionTitle>No targets set</SectionTitle>
          <p className="text-body text-ink/70">
            Targets give every figure something to be measured against, and put a
            progress bar here.{" "}
            <Link
              href={reportHref("/reporting/targets", ctx)}
              className="underline underline-offset-4"
            >
              {selfServe ? "Set yours" : "Set them for this client"}
            </Link>
            .
          </p>
        </Card>
      ) : null}

      {/* First-time setup (§10.3). **The signal is the benchmark
          description**, because `/reporting/settings` is the only thing
          that writes it — so null means they have never been through
          setup, whereas a business name is filled in automatically with
          their own name when the workspace is created and proves
          nothing.

          A prompt rather than a wall: §4's instinct is that a report
          with nothing in it still shows you the shape of itself, and
          being made to answer three questions before seeing anything
          would be the opposite. */}
      {stage5 && ctx.canEdit && ctx.workspace.benchmark_business_description === null ? (
        <Card className="mt-8">
          <SectionTitle>Set your report up</SectionTitle>
          <p className="text-body text-ink/70">
            Three short answers — what the business is called, what it
            does, and roughly what your time is worth — and the sections
            you actually use. It takes a minute and you only do it once.
          </p>
          <ButtonLink
            href={reportHref("/reporting/settings", ctx)}
            size="sm"
            className="mt-4"
          >
            Set your report up
          </ButtonLink>
        </Card>
      ) : null}

      {/* §8.1's way to turn a section off, and §10.3's setup answers.
          Only for somebody who is their own editor — a retainer client
          has neither, and Allegro reaches a client's settings from the
          admin screen instead. */}
      {ctx.canEdit && stage5 ? (
        <p className="mt-6 text-small text-ink/60">
          <Link
            href={reportHref("/reporting/settings", ctx)}
            className="underline underline-offset-4"
          >
            Your report settings
          </Link>{" "}
          — the business, your hourly rate, and which sections you use.
        </p>
      ) : null}

      {ctx.canEdit && leadsCard ? <div className="mt-8">{leadsCard}</div> : null}

      <div
        className={`mt-8 grid gap-6 ${
          sidebar ? "lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" : "max-w-3xl"
        }`}
      >
        <div className="flex flex-col gap-6">
          {/* **Not on a self-serve report at all** (Dom, 9 Oct). A
              member has no strategist: the card said "Your strategist
              hasn't written this month's note yet" to somebody who was
              never going to get one, which reads as a thing that is
              late rather than a thing that does not exist. Their own
              reflection is the equivalent, and it is theirs to write. */}
          {ctx.workspace.kind === "retainer" ? (
            <StrategistNotes
              notes={overviewNotes}
              canWrite={ctx.canEdit && !locked}
              workspaceId={ctx.workspace.id}
              month={ctx.month.month}
              category=""
              mine={mine}
              emptyMessage="Your Allegro team hasn't written this month's note yet."
            />
          ) : null}

          {/* §8's member half: their own reflection, where a retainer
              client reads Nina's note. Not locked, because a member's
              months never are — they are their own editor. */}
          {stage5 && ctx.canEdit ? (
            <Reflection
              note={
                figures.data.notes.find(
                  (n) =>
                    n.note_type === "reflection" &&
                    n.author_id === ctx.reportUser.id &&
                    !n.category,
                ) ?? null
              }
              workspaceId={ctx.workspace.id}
              month={ctx.month.month}
              monthLabel={ctx.month.label}
            />
          ) : null}

          {/* Objectives are both kinds' — "what we are doing about it"
              is as much a member's question as a client's. Only the
              reply box is a conversation with Allegro, so only it stays
              retainer-only. */}
          {stage5 ? (
            <Objectives
              objectives={objectives}
              canWrite={ctx.canEdit}
              workspaceId={ctx.workspace.id}
              month={ctx.month.month}
              selfServe
            />
          ) : null}

          {ctx.workspace.kind === "retainer" ? (
            <>
              <Objectives
                objectives={objectives}
                canWrite={ctx.canEdit && !locked}
                workspaceId={ctx.workspace.id}
                month={ctx.month.month}
              />
              <ClientReplies
                replies={replies}
                canReply={canReply}
                currentUserId={ctx.reportUser.id}
                workspaceId={ctx.workspace.id}
                month={ctx.month.month}
                monthLabel={ctx.month.label}
              />
            </>
          ) : null}
        </div>

        {sidebar ? (
          <div
            className={`flex flex-col gap-6 ${
              // Stacked on a phone, the client's chart would otherwise land
              // after "Anything you'd like to say?" — inviting a comment on
              // figures they have not been shown yet. It goes with the KPI
              // strip instead, and the written half follows. An editor's
              // column keeps its place: theirs is actions, not an exhibit.
              ctx.canEdit ? "" : "order-first lg:order-none"
            }`}
          >
            {sidebar}
          </div>
        ) : null}
      </div>

      {/* **Full width, outside the two-column grid.** Thirteen columns
          in the narrow column of a 2fr/1fr layout is the wrong shape for
          it, and inside that grid it also sat over the publish control
          on a phone — the year is the width of the page. */}
      {/* **Not on a month this reader cannot see.** The page above says
          "being prepared" to a client whose month is not out yet, and
          the year grid underneath it was still listing the figures —
          and, on a per-row page like Funnels, naming their funnels.
          Same gate as the report body: `monthPublished` is "this reader
          may see this month", always true for an editor. */}
      {ctx.monthPublished ? (
        <YearTable
          rows={yearRows}
          year={Number(ctx.month.month.slice(0, 4))}
          currency={ctx.workspace.currency}
          currentMonthIndex={yearMonths.indexOf(ctx.month.month)}
        />
      ) : null}

    </ReportShell>
  );
}

/**
 * What is still to fill in (§8.1: "Any visible category without its core
 * fields filled keeps its orange marker until it's done").
 *
 * Only for the people who fill it in. A retainer client seeing a checklist of
 * their strategist's homework is not information they can act on.
 */
function StillToFill({
  ctx,
  figures,
}: {
  ctx: Awaited<ReturnType<typeof resolveReportContext>>;
  figures: Awaited<ReturnType<typeof getMonthFigures>>;
}) {
  const rows = shownCategories(ENTRY_CATEGORIES, ctx.workspace).map((category) => ({
    category,
    // Shared, because Offers stores its figures per offer and a month-level
    // lookup finds none of them.
    ...categoryCompletion(figures, category.key),
  }));

  // A section with nothing to fill in is finished, not excluded. Counted
  // the old way, a member with no funnels and no ads could never reach
  // "9 of 9" however much they typed.
  const isDone = (r: { filled: number; total: number }) =>
    r.total === 0 || r.filled === r.total;
  const done = rows.filter(isDone).length;

  return (
    <Card>
      <SectionTitle aside={`${done} of ${rows.length} done`}>
        Still to fill in
      </SectionTitle>
      <ul className="flex flex-col gap-1">
        {rows.map(({ category, filled, total }) => {
          const complete = isDone({ filled, total });
          return (
            <li
              key={category.key}
              data-completion={category.key}
              data-filled={filled}
              data-total={total}
            >
              <Link
                href={reportHref(`/reporting/enter/${category.slug}`, ctx)}
                className="flex items-center justify-between gap-3 rounded-xl px-3 py-2 transition hover:bg-cream-deep"
              >
                <span className="flex items-center gap-2.5 text-body text-ink">
                  <span
                    aria-hidden
                    className={`size-2.5 shrink-0 rounded-full ${
                      complete
                        ? "bg-[#1f7a4d]"
                        : filled > 0
                          ? "bg-orange"
                          : "border border-ink/25"
                    }`}
                  />
                  {category.label}
                </span>
                <span className="font-num text-caption text-ink/55">
                  {filled}/{total}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <Eyebrow className="mt-4">Core fields only</Eyebrow>
    </Card>
  );
}
