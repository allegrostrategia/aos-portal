/**
 * What is in one client's report (Nina, 27 November 2026).
 *
 * "Not every retainer client needs every part of the report." Nine tick
 * boxes on their card, and a section that is off disappears rather than
 * standing empty.
 *
 * Two halves, and the second is the one that matters.
 *
 * The first is the action: who may press it, and the three answers that
 * would be silent if they were wrong — a member's own choice refused, a
 * report of nothing refused, and a section nobody was asked about left
 * alone.
 *
 * The second is the promise underneath the feature: **hiding a section
 * changes what is drawn and nothing else.** Figures cross sections —
 * `PULLED_FROM` maps Offers' revenue onto Financials — so a client
 * without Offers must still get the right Revenue. That test has been
 * owed since the stage 5 plan asked for it on 9 October and is at the
 * bottom of this file. It is the reason `shown.ts` is a display-side
 * filter and goes nowhere near `getMonthFigures`.
 */
import test from "node:test";
import assert from "node:assert/strict";

import "./hooks.mjs";
import { createTestDatabase, asMember } from "./pglite.mjs";
import { configure } from "./stubs/supabase-server.mjs";

process.env.NEXT_PUBLIC_SITE_URL = "https://aos.allegrostrategia.com";

const { saveReportSections } = await import("../../src/lib/admin/report-users.ts");
const { getMonthFigures } = await import("../../src/lib/reporting/month-figures.ts");
const { ENTRY_CATEGORIES } = await import("../../src/lib/reporting/categories.ts");

const NINA = "11111111-1111-1111-1111-111111111111";
const ELIZE = "22222222-2222-2222-2222-222222222222";
const CLIENT = "33333333-3333-3333-3333-333333333333";
const MEMBER = "44444444-4444-4444-4444-444444444444";
const AUG = "2026-08-01";
const SEP = "2026-09-01";

const db = await createTestDatabase();

await db.exec(`
  insert into auth.users (id, email) values
    ('${NINA}','nina@allegro.test'),
    ('${ELIZE}','elize@allegro.test'),
    ('${CLIENT}','bella@client.test'),
    ('${MEMBER}','ruth@member.test');
  insert into public.members (id, email, full_name, role, status) values
    ('${NINA}','nina@allegro.test','Nina Oliver','admin','active'),
    ('${MEMBER}','ruth@member.test','Ruth Member','member','active');
`);

let WS;
let MEMBER_WS;
let OFFER;
let PLATFORM;
await asMember(db, NINA, async () => {
  WS = (
    await db.query(`select (public.create_report_workspace(
      '${CLIENT}', 'retainer', 'Northwind Studio', 'Bella Test', '${AUG}')).id as id`)
  ).rows[0].id;
  MEMBER_WS = (
    await db.query(`select (public.create_report_workspace(
      '${MEMBER}', 'aos_member', 'Ruth Coaching', 'Ruth', '${AUG}')).id as id`)
  ).rows[0].id;
  await db.query(`select public.assign_report_team_member('${WS}', '${ELIZE}', 'Elize')`);

  // An offer, and money received against it in September. Without real
  // money the last test would compare null with null and prove nothing.
  OFFER = (
    await db.query(`insert into public.report_entities (workspace_id, entity_type, name, price)
                    values ('${WS}', 'offer', 'Signature programme', 2000) returning id`)
  ).rows[0].id;
  const rows = await db.query(
    `insert into public.report_sales_rows (workspace_id, name, row_type, offer_entity_id, recurrence)
     values ('${WS}', 'Signature programme', 'offer', '${OFFER}', 'none'),
            ('${WS}', 'A bespoke project', 'client', null, 'none')
     returning id, row_type`,
  );
  const offerRow = rows.rows.find((r) => r.row_type === "offer").id;
  const clientRow = rows.rows.find((r) => r.row_type === "client").id;
  await db.query(`insert into public.report_actuals (workspace_id, sales_row_id, month, amount)
                  values ('${WS}', '${offerRow}', '${SEP}', 2000),
                         ('${WS}', '${clientRow}', '${SEP}', 750)`);
  // And one Offers figure typed against the offer, so there is something
  // that can be checked as still being there.
  await db.query(`insert into public.report_values
                    (workspace_id, month, metric_key, entity_id, value, entered_by)
                  values ('${WS}', '${SEP}', 'offers_units_sold', '${OFFER}', 4, '${NINA}')`);

  /**
   * A platform, with reach and interactions on it.
   *
   * **This is what makes the invariance test bite**, and it was not
   * obvious: Financials' revenue is read off the Actual grid and Offers'
   * sums off the offer rows, so neither goes anywhere near the metric
   * list — moving the filter into `getMonthFigures` left both of them
   * correct and the test green.
   *
   * A social figure is different. Every one of them hangs off a
   * platform, and which row to read is decided by the metric's own
   * `entity_type` — so a Social Media metric missing from that list
   * stops resolving rather than stops showing, and the engagement rate
   * below silently becomes null. That is the failure the display-side
   * rule exists to prevent, and now the one the test provokes.
   */
  PLATFORM = (
    await db.query(`insert into public.report_entities
                      (workspace_id, entity_type, name, platform_kind)
                    values ('${WS}', 'social_platform', 'Instagram', 'instagram')
                    returning id`)
  ).rows[0].id;
  await db.query(`insert into public.report_values
                    (workspace_id, month, metric_key, entity_id, value, entered_by)
                  values ('${WS}', '${SEP}', 'social_media_reach', '${PLATFORM}', 8000, '${NINA}'),
                         ('${WS}', '${SEP}', 'social_media_likes_plus_comments', '${PLATFORM}', 400, '${NINA}')`);
});

const as = (uid) => configure(db, uid);

const form = (workspaceId, shown) => {
  const f = new FormData();
  f.set("workspace_id", workspaceId);
  for (const key of shown) f.append("shown", key);
  return f;
};

/** Every section ticked, which is what every client has today. */
const ALL = ENTRY_CATEGORIES.map((c) => c.key);

const hiddenOf = async (id) =>
  (
    await asMember(db, NINA, () =>
      db.query(`select coalesce(array_to_string(hidden_categories, ','), '') as hidden
                  from public.report_workspaces where id = '${id}'`),
    )
  ).rows[0].hidden;

const setHidden = (id, keys) =>
  asMember(db, NINA, () =>
    db.query(`update public.report_workspaces
                 set hidden_categories = '{${keys.join(",")}}'::public.report_category[]
               where id = '${id}'`),
  );

// ---------------------------------------------------------------------------
// Who may
// ---------------------------------------------------------------------------

test("a team member cannot change what a client's report holds", async () => {
  // Elize enters figures. What a client is shown is Nina's, the same
  // rule the pending contact follows — and `requireAdmin` is what says
  // so, which is a redirect rather than a message.
  as(ELIZE);
  await assert.rejects(() => saveReportSections(null, form(WS, ["financials"])), /REDIRECT:/);
  assert.equal(await hiddenOf(WS), "", "and nothing moved");
});

test("nor can a member, on anybody's", async () => {
  as(MEMBER);
  await assert.rejects(() => saveReportSections(null, form(WS, ["financials"])), /REDIRECT:/);
  assert.equal(await hiddenOf(WS), "");
});

// ---------------------------------------------------------------------------
// What it does
// ---------------------------------------------------------------------------

test("Nina turns two sections off, and is told what they now get", async () => {
  as(NINA);
  const result = await saveReportSections(
    null,
    form(
      WS,
      ALL.filter((key) => key !== "trial_reels" && key !== "ads"),
    ),
  );

  assert.equal(result?.error, undefined);
  const hidden = (await hiddenOf(WS)).split(",");
  assert.ok(hidden.includes("trial_reels"), "what was not ticked is hidden");
  assert.ok(hidden.includes("ads"), "both of them, not just the first");
  assert.ok(!hidden.includes("financials"), "and what was ticked is not");
  assert.match(
    result?.notice ?? "",
    new RegExp(`gets ${ALL.length - 2} of ${ALL.length} sections`),
    "the count is in the sentence, so a mis-click is visible",
  );
  // Said every time, because it is the thing nobody can see: the figures
  // for those two sections are still in the database.
  assert.match(result?.notice ?? "", /Nothing was deleted/);
});

test("ticking them back on brings the sections back", async () => {
  as(NINA);
  const result = await saveReportSections(null, form(WS, ALL));
  assert.equal(result?.error, undefined);
  assert.equal(await hiddenOf(WS), "", "nothing hidden at all");
  assert.match(result?.notice ?? "", new RegExp(`all ${ALL.length} sections`));
});

test("a report of nothing is refused", async () => {
  as(NINA);
  const result = await saveReportSections(null, form(WS, []));
  assert.match(result?.error ?? "", /Keep at least one section/);
  assert.equal(await hiddenOf(WS), "", "and the save did not half-happen");
});

test("a member chooses their own, and this screen cannot overrule it", async () => {
  // Dom, 27 November: members are unchanged. Their sections are theirs,
  // on their own settings screen — so an admin action that could write
  // the same column would let a member's choice be taken away without
  // them being told. Refused in the action, not only left off the page:
  // a Server Action is a public endpoint.
  await setHidden(MEMBER_WS, ["ads"]);
  as(NINA);
  const result = await saveReportSections(null, form(MEMBER_WS, ALL));
  assert.match(result?.error ?? "", /chooses their own sections/);
  assert.equal(await hiddenOf(MEMBER_WS), "ads", "their own choice is still theirs");
});

test("a section this form never asked about is left exactly as it was", async () => {
  // The checklist holds the nine entry sections. Launches is a category
  // too, and so is the Overview, and a stage that has not shipped would
  // not be offered either — writing the whole column from the boxes
  // would quietly turn those back on for somebody.
  await setHidden(WS, ["launches", "ads"]);
  as(NINA);
  const result = await saveReportSections(null, form(WS, ALL));

  assert.equal(result?.error, undefined);
  assert.equal(
    await hiddenOf(WS),
    "launches",
    "Ads came back because it was ticked; Launches stayed off because nobody was asked",
  );
  await setHidden(WS, []);
});

test("and one that does not exist cannot be saved onto a client", async () => {
  as(NINA);
  const result = await saveReportSections(null, form(WS, [...ALL, "profit_and_vibes"]));
  assert.equal(result?.error, undefined, "an unknown tick is ignored, not an error");
  assert.equal(await hiddenOf(WS), "", "and it is certainly not stored");
});

// ---------------------------------------------------------------------------
// The promise underneath it: hiding changes what is drawn, and nothing else
// ---------------------------------------------------------------------------

const figuresWith = (hidden) => {
  configure(db, NINA);
  return getMonthFigures({
    workspace: {
      id: WS,
      kind: "retainer",
      currency: "GBP",
      track_offer_hours: true,
      hidden_categories: hidden,
    },
    month: { month: SEP, previous: AUG, label: "September 2026" },
  });
};

test("Offers turned off, and Financials still has the money that came in", async () => {
  // **The test the 9 October plan asked for and never got.**
  //
  // `financials_revenue_from_offers` is pulled from the Actual grid's
  // offer rows — the same money the Offers screen reports — so if the
  // section's figures were filtered out of the arithmetic rather than
  // out of the page, a client without Offers would be shown a revenue
  // missing most of their money. That is not hiding a section, it is
  // losing a number, and it is why `shown.ts` never touches
  // `getMonthFigures`.
  const whole = await figuresWith([]);
  const trimmed = await figuresWith(["offers"]);

  assert.equal(
    whole.results.financials_revenue_from_offers,
    2000,
    "the fixture really does have offer money in it",
  );
  assert.equal(
    trimmed.results.financials_revenue_from_offers,
    2000,
    "and hiding Offers does not take it off Financials",
  );
  assert.equal(trimmed.results.financials_other_income, 750, "nor the bespoke money");
});

test("and nothing anywhere in the month is worked out differently", async () => {
  /**
   * The whole claim rather than a sample of it: every worked-out figure
   * in the month, with two sections turned off.
   *
   * **Social Media is in this list for a reason.** Written with Offers
   * alone it proved less than it looked: Financials reads its revenue
   * off the Actual grid and Offers its sums off the offer rows, so
   * neither notices the metric list at all — moving the filter into
   * `getMonthFigures`, which is the one thing this rule forbids, left
   * the test green. Every Social Media figure hangs off a platform and
   * is resolved THROUGH that list, so the engagement rate goes null the
   * moment the list is trimmed. Found by mutating `month-figures.ts` to
   * do exactly the forbidden thing and watching this pass.
   */
  const whole = await figuresWith([]);
  const trimmed = await figuresWith(["offers", "social_media"]);

  assert.equal(
    whole.results.social_media_engagement_rate,
    5,
    "400 interactions on 8,000 reach, and a real number to lose",
  );
  assert.deepEqual(
    trimmed.results,
    whole.results,
    "the arithmetic does not depend on what is shown",
  );
});

test("and the hidden section's own figures are still there to come back", async () => {
  /**
   * **Through the press, not through a hand-made context.**
   *
   * Written against `figuresWith(["offers"])` this said nothing about
   * the feature: it read a workspace object made up in this file, so the
   * action could have deleted every Offers figure on its way past and
   * the test would still have found them. Proved by giving
   * `saveReportSections` a tidy-up that deletes the hidden sections'
   * values — the thing a careless version of this would obviously do —
   * and watching it stay green.
   *
   * So this one turns Offers off the way Nina does, then looks at the
   * figures.
   */
  as(NINA);
  const off = await saveReportSections(
    null,
    form(
      WS,
      ALL.filter((key) => key !== "offers"),
    ),
  );
  assert.equal(off?.error, undefined);
  assert.equal(await hiddenOf(WS), "offers");

  const stored = await asMember(db, NINA, () =>
    db.query(`select value from public.report_values
               where workspace_id = '${WS}' and metric_key = 'offers_units_sold'`),
  );
  assert.deepEqual(
    stored.rows.map((r) => Number(r.value)),
    [4],
    "the typed figure is still in the database with its section off",
  );

  const trimmed = await figuresWith(["offers"]);
  assert.equal(
    trimmed.data.values.get("offers_units_sold", OFFER),
    4,
    "and still readable",
  );
  assert.equal(
    trimmed.results.offers_total_revenue_from_offers,
    2000,
    "with Offers' own sums still worked out, ready for it being ticked again",
  );

  // Which is what makes turning it back on a display change and not a
  // re-entry: the same number, from the same rows.
  as(NINA);
  assert.equal((await saveReportSections(null, form(WS, ALL)))?.error, undefined);
  const again = await figuresWith([]);
  assert.equal(again.data.values.get("offers_units_sold", OFFER), 4);
  assert.equal(await hiddenOf(WS), "", "and the section is back");
});
