import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { EntryForm } from "@/components/reporting/entry-form";
import { OffersEntry } from "@/components/reporting/offers-entry";
import { CampaignsEntry } from "@/components/reporting/campaigns-entry";
import { FunnelsEntry } from "@/components/reporting/funnels-entry";
import { TopItemsEntry } from "@/components/reporting/top-items";
import { CallWinsEntry } from "@/components/reporting/call-wins-entry";
import {
  BESPOKE_SALES,
  BESPOKE_VALUE,
  CALL_WINS_METRICS,
  CALL_WINS_SALES,
} from "@/lib/reporting/call-wins";
import { PublishBadge, ReportShell } from "@/components/reporting/report-shell";
import { PublishedLock } from "@/components/reporting/published-lock";
import { monthIsLocked } from "@/lib/reporting/locked";
import {
  choosePlatform,
  platformKindOf,
  platformsOf,
} from "@/lib/reporting/platforms";
import { PlatformsEntry } from "@/components/reporting/platforms-entry";
import { SocialEntry } from "@/components/reporting/social-entry";
import { SalesGrid } from "@/components/reporting/sales-grid";
import { ExpenseGrid } from "@/components/reporting/expense-grid";
import { HoursGrid } from "@/components/reporting/hours-grid";
import { getTopPosts } from "@/lib/reporting/top-post-queries";
import { STAGE_6 } from "@/lib/reporting/categories";
import { uploadFor } from "@/lib/reporting/csv/upload-for";
import { unpublishWarning } from "@/lib/reporting/unpublish-warning";
import { getPublishedMonths } from "@/lib/reporting/queries";
import {
  ENTRY_CATEGORIES,
  SHIPPED_CATEGORIES,
  categoryBySlug,
} from "@/lib/reporting/categories";
import { reportHref, resolveReportContext, reportSearch }
  from "@/lib/reporting/context";
import { categoryShown, shownCategories } from "@/lib/reporting/shown";
import { savedNotice } from "@/lib/reporting/saved-notice";
import { monthLabel } from "@/lib/reporting/months";
import {
  getClientFlow,
  getMetrics,
  getMetricsFor,
  getMonthData,
  getTopItems,
} from "@/lib/reporting/queries";
import { getMonthFigures, sectionStates } from "@/lib/reporting/month-figures";
import { expensesThisMonth } from "@/lib/reporting/ledger";
import { activeClientsAtStart, openingFigures } from "@/lib/reporting/client-flow";
import { VISIBLE_OPTIONAL } from "@/lib/reporting/completion";
import { platformMetrics } from "@/lib/reporting/platform-metrics";
import { openingNote, type OpeningNote } from "@/lib/reporting/opening-note";
import { Card, SectionTitle } from "@/components/ui/card";

export const metadata: Metadata = {
  title: "Enter your data — aOS",
};

/**
 * The entry screen, for one category and one month.
 *
 * One page for every category: the fields come from `report_metrics`, so
 * adding a field to the brief is a row in the seed and nothing here changes
 * (§9). The categories that are not ready yet have no route at all rather
 * than a page saying so — §13's one-route rule.
 */
export default async function EnterCategoryPage({
  params,
  searchParams,
}: PageProps<"/reporting/enter/[category]">) {
  const { category: slug } = await params;
  const search = await searchParams;

  const category = categoryBySlug(slug);
  if (!category || !category.entry) notFound();

  const ctx = await resolveReportContext(reportSearch(search));

  // A retainer client has no entry screen at all (§2: they view and comment).
  // Sent to the report rather than shown a refusal — the refusal would be
  // explaining a screen that is not theirs to think about.
  if (!ctx.canEdit) {
    redirect(reportHref(`/reporting/${category.slug}`, ctx));
  }

  // Hidden categories do not appear and do not count towards completion
  // (§8.1), so there is nothing here to fill in either.
  if (!categoryShown(ctx.workspace, category.key)) {
    redirect(reportHref("/reporting", ctx));
  }

  const [metrics, data, figures] = await Promise.all([
    getMetricsFor(category.key),
    getMonthData(ctx.workspace.id, ctx.month.month, ctx.month.previous),
    // Every section's state, not just this one's: the tab row shows a
    // marker on all of them and the header counts them. One more query on
    // a screen that already makes two, in parallel with them.
    getMonthFigures(ctx),
  ]);

  // The mockups' "6 of 10 sections complete" bar and the per-tab ticks.
  const { states, done, total } = sectionStates(figures, ctx.workspace.hidden_categories);
  const shellProgress = { done, total };

  const previousLabel = ctx.month.previous
    ? monthLabel(ctx.month.previous).split(" ")[0]
    : null;

  // Hoisted above the three screens that return early. Offers, Funnels
  // and Ads each have their own, and the upload card asks this.
  const locked = monthIsLocked(ctx.workspace, data.period?.published_at);

  /**
   * **Where "Save & next section" goes, for every screen** — including
   * the three that return early (Dom, 14 November: Ads had "Save this
   * month" and no way on). Hoisted here for that reason.
   */
  const order = shownCategories(ENTRY_CATEGORIES, ctx.workspace);
  const position = order.findIndex((c) => c.key === category.key);
  const next = position >= 0 ? order[position + 1] : undefined;
  // The section after the last of those, when this client has it.
  const launchesNext =
    !next &&
    SHIPPED_CATEGORIES.some((c) => c.key === "launches") &&
    categoryShown(ctx.workspace, "launches");
  const nextHref = next
    ? reportHref(`/reporting/enter/${next.slug}`, ctx)
    : launchesNext
      ? reportHref("/reporting/launches", ctx)
      : null;
  const nextLabel = nextHref ? "Save & next section" : null;
  const nextName = next?.label ?? (launchesNext ? "Launches" : null);

  // Offers is the one Stage 2 category whose figures hang off a row rather
  // than off the month (§5.9), so it has its own screen. The generic form
  // below would write one figure per metric per month and quietly merge
  // four offers into one.
  if (category.key === "offers") {
    const offers = data.entities.filter((e) => e.entity_type === "offer");
    const cell = (source: typeof data.values, key: string, id: string) =>
      [`${key}|${id}`, source.get(key, id)] as const;
    // Three, not four: an offer's revenue is money received on the
    // Financials rows linked to it, and is passed in below rather than
    // read from `report_values`, which refuses to store a pulled figure.
    const KEYS = [
      "offers_units_sold",
      "offers_hours_spent_delivering",
      "offers_other_direct_costs",
    ];
    const offerRevenue = Object.fromEntries(
      figures.offerRows.map((row) => [row.id, row.revenue ?? null]),
    );

    return (
      <ReportShell
        ctx={ctx}
        active={category.key}
        path={`/reporting/enter/${category.slug}`}
        title="Enter your data"
        progress={shellProgress}
        sectionStatus={states}
        tagline={`${category.label} · ${ctx.month.label}`}
        actions={
          <PublishBadge
            kind={ctx.workspace.kind}
            publishedAt={data.period?.published_at ?? null}
            show={ctx.showDraftState}
          />
        }
      >
        <OffersEntry
          revenue={offerRevenue}
          nextHref={nextHref}
          nextLabel={nextLabel}
          workspaceId={ctx.workspace.id}
          month={ctx.month.month}
          previousLabel={previousLabel}
          currency={ctx.workspace.currency}
          trackHours={ctx.workspace.track_offer_hours}
          offers={offers}
          values={Object.fromEntries(
            offers.flatMap((o) => KEYS.map((k) => cell(data.values, k, o.id))),
          )}
          previous={Object.fromEntries(
            offers.flatMap((o) => KEYS.map((k) => cell(data.previous, k, o.id))),
          )}
        />
      </ReportShell>
    );
  }

  // §5.8. Only Client Experience needs it, and loading a client's whole
  // history for the other eight screens would be work for nothing.
  const flow =
    category.key === "client_experience"
      ? await getClientFlow(ctx.workspace.id, ctx.month.month)
      : [];
  const opening = openingFigures(flow);
  const clientsAtStart = activeClientsAtStart(flow, ctx.month.month) ?? null;
  const note =
    category.key === "client_experience"
      ? openingNote({
          ...opening,
          thisMonth: ctx.month.month,
          firstMonth: ctx.workspace.first_month,
          carried: clientsAtStart,
        })
      : null;
  // What is typed here is the figure in use only on the month that holds it
  // — or on the month about to hold it, when there is none yet.
  const openingAppliesHere = note?.kind === "ask" || note?.kind === "in_use";

  // §5.8's opening figure is typed once, so its box appears on one month
  // and not on the other eleven — Dom, 6 Oct: "I don't want Nina prompted
  // in the wrong month." It is a `core` metric, so without this the generic
  // form would render it on every screen.
  // Funnels hangs off a funnel, and additionally depends on another
  // entity's price — see funnel-price.ts for why the month keeps its own.
  if (category.key === "funnels") {
    const offers = data.entities
      .filter((e) => e.entity_type === "offer")
      .map((o) => ({ id: o.id, name: o.name, price: o.price }));

    /**
     * Each funnel with the steps it holds, in order (30 November).
     *
     * **Every step, including the ones taken out**, because the entry
     * screen is where somebody puts one back — and because a step with
     * figures against it has to stay reachable. The card itself draws
     * the inactive ones in their own group.
     */
    const stepsOf = (funnelId: string) =>
      data.entities
        .filter((e) => e.entity_type === "funnel_step" && e.parent_entity_id === funnelId)
        .map((e) => ({
          id: e.id,
          name: e.name,
          stepType: e.step_type!,
          price: e.price,
          sortOrder: e.sort_order,
          active: e.active,
        }))
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

    const funnels = data.entities
      .filter((e) => e.entity_type === "funnel")
      .map((f) => ({
        id: f.id,
        name: f.name,
        active: f.active,
        linkedOfferId: f.linked_offer_id,
        steps: stepsOf(f.id),
      }));

    const allSteps = funnels.flatMap((f) => f.steps);
    const byStep = (source: typeof data.values, key: string) =>
      Object.fromEntries(allSteps.map((step) => [step.id, source.get(key, step.id)]));

    return (
      <ReportShell
        ctx={ctx}
        active={category.key}
        path={`/reporting/enter/${category.slug}`}
        title="Enter your data"
        progress={shellProgress}
        sectionStatus={states}
        tagline={`${category.label} · ${ctx.month.label}`}
        actions={
          <PublishBadge
            kind={ctx.workspace.kind}
            publishedAt={data.period?.published_at ?? null}
            show={ctx.showDraftState}
          />
        }
      >
        <FunnelsEntry
          nextHref={nextHref}
          nextLabel={nextLabel}
          workspaceId={ctx.workspace.id}
          month={ctx.month.month}
          monthLabel={ctx.month.label}
          published={Boolean(data.period?.published_at)}
          previousLabel={previousLabel}
          currency={ctx.workspace.currency}
          funnels={funnels}
          offers={offers}
          counts={byStep(data.values, "funnels_step_count")}
          prices={byStep(data.values, "funnels_step_price_at_month")}
          previousCounts={byStep(data.previous, "funnels_step_count")}
        />
      </ReportShell>
    );
  }

  // Ads hangs off a campaign the way Offers hangs off an offer (§5.7), so
  // it gets its own screen for the same reason: the generic form writes
  // one figure per metric per month and would merge nine campaigns into
  // one set of totals.
  if (category.key === "ads") {
    const campaigns = data.entities.filter((e) => e.entity_type === "ad_campaign");
    const CAMPAIGN_KEYS = [
      "ads_spend",
      "ads_impressions",
      "ads_link_clicks",
      "ads_leads",
      "ads_purchases",
      "ads_revenue_from_ads",
      "ads_reach",
    ];
    const cell = (source: typeof data.values, key: string, id: string) =>
      [`${key}|${id}`, source.get(key, id)] as const;

    return (
      <ReportShell
        ctx={ctx}
        active={category.key}
        path={`/reporting/enter/${category.slug}`}
        title="Enter your data"
        progress={shellProgress}
        sectionStatus={states}
        tagline={`${category.label} · ${ctx.month.label}`}
        actions={
          <PublishBadge
            kind={ctx.workspace.kind}
            publishedAt={data.period?.published_at ?? null}
            show={ctx.showDraftState}
          />
        }
      >
        <CampaignsEntry
          nextHref={nextHref}
          nextLabel={nextLabel}
          upload={
            STAGE_6
              ? await uploadFor({
                  category: category.key,
                  locked,
                  canEdit: ctx.canEdit,
                  kind: ctx.workspace.kind,
                  workspaceId: ctx.workspace.id,
                  monthLabel: ctx.month.label,
                })
              : null
          }
          workspaceId={ctx.workspace.id}
          month={ctx.month.month}
          previousLabel={previousLabel}
          currency={ctx.workspace.currency}
          campaigns={campaigns}
          values={Object.fromEntries(
            campaigns.flatMap((c) => CAMPAIGN_KEYS.map((k) => cell(data.values, k, c.id))),
          )}
          previous={Object.fromEntries(
            campaigns.flatMap((c) => CAMPAIGN_KEYS.map((k) => cell(data.previous, k, c.id))),
          )}
        />
      </ReportShell>
    );
  }

  /**
   * The figures that belong to the MONTH, which is what this form holds.
   *
   * Offers, Funnels and Ads have screens of their own above and never
   * reach here. Leads & Conversions does — and since 16 November two of
   * its figures hang off an offer (§5.6, "what they bought, by offer").
   * One box per metric would add four offers together and store the
   * result as the month's, which is the quiet kind of wrong: a figure,
   * on the screen, belonging to nobody. They are entered in the
   * breakdown below the form instead.
   *
   * Social Media's are the exception that stays: every one of them hangs
   * off a platform, and `entityOf` is what addresses them.
   */
  /**
   * **The platform the pill is showing**, hoisted above the figure list
   * because since 17 November it decides WHICH figures that list holds
   * (§5.2's per-platform sets). It used to only decide their values.
   */
  const shownPlatform = choosePlatform(data.entities, ctx.platformRequested);

  // No platform row yet is Instagram, not "no kind said" — see
  // `platformKindOf`, which is where that rule lives for all the
  // screens that need it.
  const platformKind = platformKindOf(shownPlatform);

  const monthly = platformMetrics(
    metrics,
    platformKind,
    /**
     * Anything this platform already holds a figure for stays on screen
     * whatever its kind now says, so a kind corrected — "Other" put
     * right as LinkedIn — leaves nothing stranded in the database with
     * no box to show it in. Rule 7, applied to a figure rather than a
     * record.
     */
    (key) => data.values.get(key, shownPlatform?.id ?? null) !== null,
  ).filter(
    (m) =>
      (m.entity_type === null || m.entity_type === "social_platform") &&
      // And §5.6's bespoke pair, which belongs to the month and would
      // otherwise appear twice on one screen: once as a box in this form
      // and once in the breakdown's own row, with two save buttons and
      // no way to tell which one won.
      !CALL_WINS_METRICS.has(m.key),
  );

  // The main list is the core fields plus decision 28's four, which are
  // optional but stay on screen — see VISIBLE_OPTIONAL for why.
  const core = monthly
    .filter((m) => m.input_type === "core" || VISIBLE_OPTIONAL.has(m.key))
    .filter((m) => m.key !== OPENING_KEY || (note?.field ?? false));
  const optional = monthly.filter(
    (m) => m.input_type === "optional" && !VISIBLE_OPTIONAL.has(m.key),
  );
  // Pulled metrics belong on the card too. "Revenue from offers" is the
  // figure the whole Financials page is built on, and leaving it off meant
  // whoever was entering could not see what the totals were working from.
  const calculated = monthly.filter(
    (m) => m.input_type === "calc" || m.input_type === "pulled",
  );

  // The calculated card needs last month for growth and rate-against-last-
  // month figures, and every typed field needs it for the hint underneath.
  // Social Media's figures hang off a platform, not off the month (§5.2),
  // and `saveCategoryValues` writes them that way. Reading them back
  // without the platform finds nothing — so every box came back empty
  // after a save, and "Worked out for you" showed dashes beside a report
  // full of figures. §9's disagreement, live since Stage 2, found 6 Oct by
  // the figure-agreement test on its first run.
  // **The platform the pill is showing**, not "the first one there is"
  // (11 November). Everything on this screen — the boxes, last month's
  // hints, the upload card and the save — has to agree about which
  // platform it is working on, so they all read this one answer.
  const platform = shownPlatform;
  const platformId = platform?.id ?? null;
  const platformPills = { chosen: platform, all: platformsOf(data.entities) };
  const entityOf = (metric: { entity_type: string | null }) =>
    metric.entity_type === "social_platform" ? platformId : null;

  const forEntry = [...core, ...optional, ...calculated];
  const initial = Object.fromEntries(
    [...core, ...optional].map((m) => [m.key, data.values.get(m.key, entityOf(m))]),
  );
  const previous = Object.fromEntries(
    forEntry.map((m) => [m.key, data.previous.get(m.key, entityOf(m))]),
  );


  // §5.3's two lists are words rather than figures, so they sit under
  // the generic form rather than inside it.
  const topItems =
    category.key === "trial_reels"
      ? await getTopItems(ctx.workspace.id, ctx.month.month)
      : null;

  // Every figure this category's formulas read from another one. Only
  // month-level typed values: anything derived is worked out by the card
  // itself, and anything per-entity has no single answer here.
  const elsewhere = Object.fromEntries(
    (await getMetrics())
      .filter((m) => m.category !== category.key && m.entity_type === null)
      .filter((m) => m.input_type === "core" || m.input_type === "optional")
      .map((m) => [m.key, data.values.get(m.key)]),
  );

  // "Save & next section" walks the entry categories in tab order.
  // Published and retainer: the same two conditions the database guard
  // applies, from the same helper, so a form never submits into a refusal.

  // Only when the card is going to be drawn, and only for the person who
  // can press the button it sits under.
  const laterPublished =
    locked && ctx.canPublish
      ? (await getPublishedMonths(ctx.workspace.id)).filter((m) => m > ctx.month.month)
      : [];
  const takingItBackWarning = unpublishWarning(laterPublished, data.values.size > 0);

  // Hoisted out of the JSX, which now chooses between two components.
  const uploadCard = STAGE_6
    ? await uploadFor({
        category: category.key,
        locked,
        canEdit: ctx.canEdit,
        kind: ctx.workspace.kind,
        // The file is a Meta export, so on LinkedIn, TikTok or YouTube
        // there is no card at all — see `uploadFor`.
        platformKind,
        workspaceId: ctx.workspace.id,
        monthLabel: ctx.month.label,
      })
    : null;

  // Financials' two grids (Nina, 11 and 13 November). The whole
  // workspace, because her grid is a year: see `getSalesLedger`.
  //
  // **From `getMonthFigures`, not a read of its own.** Revenue, other
  // income and MRR are worked out from these cells, so the grid somebody
  // types into and the card that says what it comes to must be one read —
  // two would be two answers waiting to disagree.
  const ledger = category.key === "financials" ? figures.ledger : null;
  const publishedMonths =
    category.key === "financials" && ctx.workspace.kind === "retainer"
      ? await getPublishedMonths(ctx.workspace.id)
      : [];

  // This platform's top three, for the card under the figures.
  const topPosts =
    category.key === "social_media" && platform
      ? await getTopPosts(ctx.workspace.id, ctx.month.month, platform.id)
      : [];



  return (
    <ReportShell
      ctx={ctx}
      active={category.key}
      path={`/reporting/enter/${category.slug}`}
      title="Enter your data"
      progress={shellProgress}
      sectionStatus={states}
      tagline={`${category.label} · ${ctx.month.label}`}
      platforms={category.key === "social_media" ? platformPills : undefined}
      actions={
        <PublishBadge
          kind={ctx.workspace.kind}
          publishedAt={data.period?.published_at ?? null}
          show={ctx.showDraftState}
        />
      }
    >
      {locked ? (
        <PublishedLock
          workspaceId={ctx.workspace.id}
          month={ctx.month.month}
          monthLabel={ctx.month.label}
          canUnpublish={ctx.canPublish}
          warning={takingItBackWarning}
        />
      ) : null}

      {note ? <OpeningFigureNote note={note} /> : null}

      {/* One disabled fieldset over the lot, rather than a `locked` prop
          threaded through every entry component: native, so it catches
          every control including ones added later, and it cannot be got
          round by a form this page forgot about. `display: contents` so
          the layout is exactly as it was.

          The database refuses these writes independently. This is the
          half that means nobody is invited to make one. */}
      <fieldset disabled={locked} className="contents">
      {(() => {
        const entry = {
          upload: uploadCard,
          elsewhere,
          /**
           * **The live card has to know the kind, or it disagrees with
           * the report** (§9, and §5.2's per-platform sets). The rates
           * are worked out from different figures per platform, so
           * without this "Worked out for you" printed three dashes on
           * LinkedIn — engagement rate, click-through rate and profile
           * view rate — beside the very boxes they are made of, while
           * the report had them right. Caught by looking at the
           * screenshot, which is how the other four of these were.
           */
          platformKind,
          clientsAtStart,
          openingAppliesHere,
          // §5.10: Financials' revenue is the Actual grid and its costs
          // are the expense grid, so the card that updates as you type
          // needs both. Neither is typed on this screen, so the card
          // follows a save rather than a keystroke.
          received: figures.received,
          costs: expensesThisMonth(figures.expenses.expenses, ctx.month.month),
          // **No save bar on Financials** (Dom, 13 November). Three
          // grids with their own saves sit under this form, and one box
          // left in it — so a bar saying "nothing is saved until you
          // press save" reads as if it were about the grids.
          /**
           * Where to come back to with `?saved=`, and what the last
           * save left there. Not on Financials: it saves on blur, and
           * a navigation on every box exit is not the same thing.
           */
          here:
            category.key === "financials"
              ? null
              : reportHref(`/reporting/enter/${category.slug}`, ctx, {
                  platform: category.key === "social_media" ? platformId : null,
                }),
          saved: savedNotice(search.saved),
          quietSave: category.key === "financials",
          category: category.key,
          platformId: category.key === "social_media" ? platformId : null,
          // Which platform the file will fill, said out loud because a
          // client with three platforms has three identical-looking
          // entry screens. It no longer has to warn that a Meta export
          // is Instagram's: since 18 November the card is not drawn on a
          // platform that cannot take one.
          platformFills:
            category.key === "social_media" && platform && platformPills.all.length > 1
              ? { name: platform.name }
              : null,
          categoryLabel: category.label,
          workspaceId: ctx.workspace.id,
          month: ctx.month.month,
          previousLabel,
          currency: ctx.workspace.currency,
          core,
          optional,
          calculated,
          initial,
          previous,
          nextHref,
          // "Save & Email" reads as emailing the report rather than moving
          // to the Email section. The mockup's own wording avoids that.
          nextLabel,
          // The section's own name, for the screens with no save bar —
          // there the link is the only thing saying where "next" goes.
          nextName,
        };

        // Social Media's two forms are rendered together, because one
        // upload fills both of them (Nina, 11 November) and a form
        // cannot contain another.
        return category.key === "social_media" && platform ? (
          <SocialEntry
            entry={entry}
            posts={{
              workspaceId: ctx.workspace.id,
              month: ctx.month.month,
              platformId: platform.id,
              platformName: platform.name,
              platformKind,
              posts: topPosts,
            }}
          />
        ) : (
          <EntryForm {...entry} />
        );
      })()}

      {category.key === "social_media" ? (
        <PlatformsEntry
          workspaceId={ctx.workspace.id}
          platforms={platformsOf(data.entities, { includeRetired: true })}
          chosenId={platformId}
        />
      ) : null}

      {category.key === "leads_conversions" ? (
        <CallWinsEntry
          workspaceId={ctx.workspace.id}
          month={ctx.month.month}
          here={reportHref(`/reporting/enter/${category.slug}`, ctx)}
          currency={ctx.workspace.currency}
          /* Active offers only: this is a box to type into, and an offer
             taken off sale in November is not one somebody is about to
             sell off a call. Rule 7 keeps the figure already entered
             against a retired offer — the report reads every offer with
             a figure, not every offer still on sale. */
          offers={data.entities
            .filter((e) => e.entity_type === "offer" && e.active)
            .map((e) => ({
              id: e.id,
              name: e.name,
              price: e.price,
              sales: data.values.get(CALL_WINS_SALES, e.id),
            }))}
          bespoke={{
            sales: data.values.get(BESPOKE_SALES),
            value: data.values.get(BESPOKE_VALUE),
          }}
          converted={data.values.get("leads_conversions_calls_converted")}
        />
      ) : null}

      {topItems ? (
        <TopItemsEntry
          workspaceId={ctx.workspace.id}
          month={ctx.month.month}
          thisMonth={topItems.thisMonth}
          history={topItems.history}
        />
      ) : null}
      </fieldset>

      {/* **Outside the disabled fieldset, on purpose.** A published month
          freezes its own column and the grid says so, but the months
          either side of it are still the team's to fill in — and a blanket
          `disabled` would lock a whole year because one month of it has
          gone out. */}
      {ledger ? (
        <SalesGrid
          workspaceId={ctx.workspace.id}
          month={ctx.month.month}
          currency={ctx.workspace.currency}
          rows={ledger.rows}
          actuals={ledger.actuals}
          forecasts={ledger.forecasts}
          offers={data.entities
            .filter((e) => e.entity_type === "offer" && e.active)
            .map((e) => ({ id: e.id, name: e.name }))}
          lockedMonths={publishedMonths}
          locked={locked}
        />
      ) : null}

      {ledger ? (
        <ExpenseGrid
          workspaceId={ctx.workspace.id}
          month={ctx.month.month}
          currency={ctx.workspace.currency}
          categories={figures.expenses.categories}
          expenses={figures.expenses.expenses}
          lockedMonths={publishedMonths}
          locked={locked}
        />
      ) : null}

      {/* **The one export in the product** (§11, and Nina's exception of
          11 November). Here rather than on the report, because it is for
          the person doing the books: the three grids as they are drawn,
          to paste beside a spreadsheet. */}
      {ledger ? (
        <p className="text-small text-ink/70">
          <a
            href={`/reporting/export/financials?workspace=${ctx.workspace.id}&month=${ctx.month.month}${
              ctx.previewAs ? "&preview=1" : ""
            }`}
            className="text-ink underline underline-offset-2"
          >
            Download {ctx.month.month.slice(0, 4)} as a CSV
          </a>{" "}
          — the three grids, month by month, with the totals.
        </p>
      ) : null}

      {ledger ? (
        <HoursGrid
          workspaceId={ctx.workspace.id}
          month={ctx.month.month}
          currency={ctx.workspace.currency}
          rows={ledger.rows}
          actuals={ledger.actuals}
          staff={figures.staff.staff}
          hours={figures.staff.hours}
          locked={locked}
        />
      ) : null}
    </ReportShell>
  );
}

const OPENING_KEY = "client_experience_clients_at_start_opening";

/**
 * Which opening figure is in use, said out loud.
 *
 * §5.8's figure is typed once and carried forward, so on every month but
 * one the box is not the figure doing the work — and on those months there
 * is no box at all. Every word below comes from `openingNote()`, which is
 * tested: the wording is the part that can be wrong without anybody
 * noticing, and reading my own component was not evidence that it was
 * right (Dom spotted it backwards in a handover note, 6 Oct).
 */
function OpeningFigureNote({ note }: { note: OpeningNote }) {
  if (note.kind === "ask") {
    return (
      <Card className="mb-6">
        <SectionTitle>Start with the opening figure</SectionTitle>
        <p className="text-body text-ink/70">
          &ldquo;Clients at the start, when you joined&rdquo; is typed once, on
          this month. Every month after it carries on from the month before,
          so retention, churn and the rest stay dashes until it is filled in.
        </p>
      </Card>
    );
  }

  if (note.kind === "ask_elsewhere") {
    return (
      <Card className="mb-6">
        <SectionTitle>The opening figure goes on {monthLabel(note.belongsOn)}</SectionTitle>
        <p className="text-body text-ink/70">
          It is typed once, on the first month of this client&rsquo;s reporting,
          and carried forward from there. Until it is set, retention, churn and
          active clients stay dashes on every month.
        </p>
      </Card>
    );
  }

  if (note.kind === "in_use") {
    return (
      <Card className="mb-6">
        <SectionTitle>This is the opening figure</SectionTitle>
        <p className="text-body text-ink/70">
          <span className="font-num">{note.value}</span> clients at the start,
          set on this month. Every later month carries on from here.
        </p>
      </Card>
    );
  }

  return (
    <Card className="mb-6">
      <SectionTitle>Carried from earlier</SectionTitle>
      <p className="text-body text-ink/70">
        The opening figure is <span className="font-num">{note.value}</span>,
        set on {monthLabel(note.from)}. This month starts with{" "}
        <span className="font-num">{note.carried ?? "—"}</span>, carried
        forward from the months in between.
      </p>

      {note.stray ? (
        <p className="mt-3 text-small text-deep-red">
          There is also an opening figure of{" "}
          <span className="font-num">{note.stray.value}</span> stored on this
          month. <strong>It is not in use</strong> — the earliest one is, and
          that is {monthLabel(note.from)}. Clear the box below, or clear the
          one on {monthLabel(note.from)}, so there is only one.
        </p>
      ) : null}

      {note.otherStrays.length > 0 ? (
        <p className="mt-3 text-small text-deep-red">
          {note.otherStrays.length === 1
            ? `There is another opening figure on ${monthLabel(note.otherStrays[0].month)}, and it is not in use.`
            : `There are ${note.otherStrays.length} other opening figures stored, and none of them is in use.`}
        </p>
      ) : null}
    </Card>
  );
}
