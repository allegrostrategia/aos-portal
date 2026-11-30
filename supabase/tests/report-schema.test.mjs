/**
 * Reporting tool — schema and RLS tests. Part of `npm run test:db`.
 *
 * Brief: docs/reporting/reporting-tool-brief.md §13, which asks for security
 * in both RLS and code, never RLS alone, and for draft reports and
 * unpublished notes to be unreadable to the client AT DATABASE LEVEL. That is
 * what this file checks: every assertion runs as a real signed-in user with
 * their own JWT claim, over the policies as written.
 *
 * Its own file rather than more of schema.test.mjs, which is already 125KB.
 */
import { createTestDatabase, asMember } from "./pglite.mjs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const db = await createTestDatabase();

const NINA = "11111111-0000-0000-0000-000000000001";   // admin, has a members row
const ELIZE = "11111111-0000-0000-0000-000000000002";  // team, NO members row
const RETAINER = "11111111-0000-0000-0000-000000000003"; // retainer client, NO members row
const MEMBER = "11111111-0000-0000-0000-000000000004";  // aOS member, real members row
const CHIARA = "11111111-0000-0000-0000-000000000005";  // Chiarezza, NO members row
const RIVAL = "11111111-0000-0000-0000-000000000006";   // a second retainer client
const MEMBER2 = "11111111-0000-0000-0000-000000000007"; // a second aOS member, for chat

await db.exec(`
  insert into auth.users (id, email) values
    ('${NINA}', 'nina@allegro.test'),
    ('${ELIZE}', 'elize@allegro.test'),
    ('${RETAINER}', 'client@retainer.test'),
    ('${MEMBER}', 'member@aos.test'),
    ('${CHIARA}', 'chiara@chiarezza.test'),
    ('${RIVAL}', 'rival@retainer.test'),
    ('${MEMBER2}', 'member2@aos.test');

  insert into public.members (id, email, full_name, role, status) values
    ('${NINA}', 'nina@allegro.test', 'Nina Oliver', 'admin', 'active'),
    ('${MEMBER}', 'member@aos.test', 'Marco', 'member', 'active'),
    ('${MEMBER2}', 'member2@aos.test', 'Giulia', 'member', 'active');
`);

let pass = 0, fail = 0;
const as = (uid, fn) => asMember(db, uid, fn);
const one = async (uid, sql) => (await as(uid, () => db.query(sql))).rows[0];
const count = async (uid, sql) => (await one(uid, sql)).c;

async function check(name, fn) {
  try {
    const r = await fn();
    if (r === true) { pass++; console.log(`  ok   ${name}`); }
    else { fail++; console.log(`  FAIL ${name} — got ${JSON.stringify(r)}`); }
  } catch (e) { fail++; console.log(`  FAIL ${name} — threw: ${e.message}`); }
}

async function rejects(name, fn, expect) {
  try { await fn(); fail++; console.log(`  FAIL ${name} — expected rejection, none thrown`); }
  catch (e) {
    if (!expect || e.message.includes(expect)) { pass++; console.log(`  ok   ${name}`); }
    else { fail++; console.log(`  FAIL ${name} — wrong error: ${e.message}`); }
  }
}

// ---------------------------------------------------------------------------
console.log("\n— the metric seed —");
// ---------------------------------------------------------------------------

await check("the seed migration matches what the generator produces", async () => {
  // The seed is generated from the brief's own tables. If someone hand-edits
  // the migration, the spec and the database disagree and nothing else here
  // would notice.
  await promisify(execFile)("node", ["scripts/generate-report-metrics-seed.mjs", "--check"]);
  return true;
});

await check("every category in the enum except overview has metrics", async () => {
  const r = await db.query(`
    select e.enumlabel as category, count(m.key)::int as n
    from unnest(enum_range(null::public.report_category)) e(enumlabel)
    left join public.report_metrics m on m.category = e.enumlabel
    group by 1 order by 1`);
  const empty = r.rows.filter((x) => x.n === 0).map((x) => x.category);
  // 5.1: "Overview (report only, no inputs)" — its KPIs are other categories'
  // metrics, so it is the one category that correctly has none of its own.
  return empty.length === 1 && empty[0] === "overview";
});

await check("no calc metric is missing its formula", async () =>
  (await db.query(
    `select count(*)::int c from public.report_metrics where input_type = 'calc' and formula is null`
  )).rows[0].c === 0);

// The count is deliberate: it notices a metric added or lost by accident.
// 174 at the Stage 1 seed; 175 from 5 Oct (§5.8's opening figure, which
// exists because "active clients at start" is pulled and so can never be
// typed); 176 from 6 Oct (§5.5's captured funnel price, so a price rise
// cannot rewrite a month the client has read).
// 175 from the brief's own tables plus section 6's launch keys; 182 from
// 16 Nov (§5.6's calls converted, the two per-offer fields behind "what
// they bought, by offer" — Nina — and the bespoke pair Dom added for work
// priced per job). 200 from 17 Nov: §5.2's eighteen per-platform figures,
// so LinkedIn stops being asked for saves and YouTube counts watch time
// (`docs/reporting/platform-metric-sets.md`, approved by Nina 16 Nov).
//
// **The seed holds 198 of them**; the rest are seeded by migrations of
// their own, which is why this number is not the generator's. The count
// is the point either way: a metric that silently fails to seed is a
// field that never appears on a screen.
await check("anyone signed in reads the metric list", async () =>
  (await count(RETAINER, `select count(*)::int c from public.report_metrics`)) === 213);

/**
 * And sixteen of them are retired (30 November).
 *
 * The funnel step builder replaced §5.5's fixed three-plus-four with
 * `funnels_step_count`, and a replaced metric is retired rather than
 * dropped: `report_values.metric_key` points here, so dropping the row
 * would take a year of a client's figures with it.
 *
 * Asserted as a number for the reason above it: a retirement that
 * silently does not apply is a field that goes on being asked for
 * after it has been replaced, which reads as the new feature being
 * half-built.
 */
await check("the metrics the step builder replaced are retired, not gone", async () =>
  (await count(RETAINER,
    `select count(*)::int c from public.report_metrics where retired_at is not null`)) === 16);

await check("and every one of them is a funnel metric", async () =>
  (await count(RETAINER,
    `select count(*)::int c from public.report_metrics
      where retired_at is not null and category <> 'funnels'`)) === 0);

// And the eighteen are all on Social Media, all per platform: a figure
// seeded with no entity type would be stored once a month and silently
// shared between a client's platforms, which is what
// guard_report_value_metric exists to refuse.
await check("§5.2's per-platform figures are all social, and all per platform", async () =>
  (await db.query(`
    select count(*)::int c from public.report_metrics
     where category = 'social_media' and entity_type = 'social_platform'`)).rows[0].c === 40);

// The two click-through rates of §5.2, which cannot be one row: YouTube
// reports its own and LinkedIn works its out, and input_type belongs to
// the metric rather than to the platform.
await check("YouTube's click-through rate is typed and LinkedIn's is worked out", async () => {
  const rows = (await db.query(`
    select key, input_type from public.report_metrics
     where key in ('social_media_click_through_rate', 'social_media_reported_click_through_rate')
     order by key`)).rows;
  return (
    rows.length === 2 &&
    rows[0].input_type === "calc" &&
    rows[1].input_type === "core"
  );
});

await rejects("a client cannot add a metric", () =>
  as(MEMBER, () => db.query(`
    insert into public.report_metrics (key, category, label, input_type, unit, good_direction, sort_order)
    values ('x_y', 'email', 'X', 'core', 'count', 'up', 999)`)),
  "row-level security");

// ---------------------------------------------------------------------------
console.log("\n— creating workspaces and granting access —");
// ---------------------------------------------------------------------------

await rejects("a non-admin cannot create a workspace", () =>
  as(ELIZE, () => db.query(
    `select public.create_report_workspace('${RETAINER}', 'retainer', 'Bella Ltd', 'Bella', '2026-01-01')`)),
  "Only an admin");

const WS_R = (await one(NINA, `
  select (public.create_report_workspace(
    '${RETAINER}', 'retainer', 'Bella Ltd', 'Bella Rossi', '2026-01-01')).id as id`)).id;

const WS_M = (await one(NINA, `
  select (public.create_report_workspace(
    '${MEMBER}', 'aos_member', 'Marco Studio', 'Marco', '2026-01-01')).id as id`)).id;

const WS_C = (await one(NINA, `
  select (public.create_report_workspace(
    '${CHIARA}', 'chiarezza', 'Chiara Co', 'Chiara', '2026-01-01', 'GBP', '2026-12-01')).id as id`)).id;

const WS_RIVAL = (await one(NINA, `
  select (public.create_report_workspace(
    '${RIVAL}', 'retainer', 'Rival Ltd', 'Rival', '2026-01-01')).id as id`)).id;

await check("creating a workspace grants its client in the same call", async () =>
  (await count(NINA,
    `select count(*)::int c from public.report_access
     where workspace_id = '${WS_R}' and user_id = '${RETAINER}' and role = 'client'`)) === 1);

await rejects("a non-admin cannot assign a team member", () =>
  as(ELIZE, () => db.query(
    `select public.assign_report_team_member('${WS_R}', '${ELIZE}', 'Elize')`)),
  "Only an admin");

await check("Nina assigns Elize to one client", async () => {
  await one(NINA, `select public.assign_report_team_member('${WS_R}', '${ELIZE}', 'Elize Barbieri')`);
  return (await count(ELIZE,
    `select count(*)::int c from public.report_access where user_id = '${ELIZE}'`)) === 1;
});

await rejects("assigning over the client's own grant is refused", () =>
  as(NINA, () => db.query(
    `select public.assign_report_team_member('${WS_R}', '${RETAINER}', 'Bella')`)),
  "is the client on this workspace");

await check("a second workspace for the same client is allowed", async () => {
  // Nina, 30 Sep: nobody knows yet whether a retainer client runs two
  // businesses. Workspace and client are separate concepts here, so this
  // needs no migration if it turns out somebody does.
  const id = (await one(NINA, `
    select (public.create_report_workspace(
      '${RETAINER}', 'retainer', 'Bella Second Ltd', 'Bella Rossi', '2026-01-01')).id as id`)).id;
  return typeof id === "string" && id !== WS_R;
});

// ---------------------------------------------------------------------------
console.log("\n— reporting identity isolation (CLAUDE.md rule 7 / brief §2) —");
//
// The whole reason retainer clients, Chiarezza attendees and Elize have no
// `members` row. has_portal_access() is `status <> 'cancelled'`, and three
// shared surfaces read it with no ownership check — so a members row created
// for convenience would put a paying client inside Piazza Sociale.
//
// Each surface is seeded with real rows first: "sees zero" proves nothing
// against an empty table.
// ---------------------------------------------------------------------------

await db.exec(`
  insert into public.chat_channels (id, kind, slug, name)
    values ('22222222-0000-0000-0000-000000000001', 'group', 'la-piazza', 'La Piazza');
  insert into public.chat_messages (channel_id, member_id, body)
    values ('22222222-0000-0000-0000-000000000001', '${MEMBER2}', 'Private to members');
  insert into public.member_profiles (member_id, display_name, completed_at)
    values ('${MEMBER2}', 'Giulia', now());
  insert into public.draws (draw_month, prize, draw_date)
    values ('2026-09-01', 'A weekend in Positano', '2026-09-28');
  insert into public.hot_seat_sessions (session_month) values ('2026-09-01');
`);

await check("an aOS member really can see those shared surfaces", async () =>
  (await count(MEMBER, `select count(*)::int c from public.chat_messages`)) === 1
  && (await count(MEMBER, `select count(*)::int c from public.member_profiles`)) === 1
  && (await count(MEMBER, `select count(*)::int c from public.draws`)) === 1
  && (await count(MEMBER, `select count(*)::int c from public.hot_seat_sessions`)) === 1);

for (const [who, uid] of [["Elize", ELIZE], ["a retainer client", RETAINER], ["a Chiarezza attendee", CHIARA]]) {
  await check(`${who} sees nothing in the members' portal`, async () => {
    const seen = {
      chat_channels: await count(uid, `select count(*)::int c from public.chat_channels`),
      chat_messages: await count(uid, `select count(*)::int c from public.chat_messages`),
      member_profiles: await count(uid, `select count(*)::int c from public.member_profiles`),
      draws: await count(uid, `select count(*)::int c from public.draws`),
      hot_seat_sessions: await count(uid, `select count(*)::int c from public.hot_seat_sessions`),
      members: await count(uid, `select count(*)::int c from public.members`),
    };
    const leaked = Object.entries(seen).filter(([, n]) => n !== 0);
    return leaked.length === 0 ? true : `leaked ${JSON.stringify(Object.fromEntries(leaked))}`;
  });

  await check(`${who} is neither an admin nor a portal member`, async () =>
    (await one(uid, `select public.is_portal_admin() a, public.has_portal_access() p`)).a === false
    && (await one(uid, `select public.is_portal_admin() a, public.has_portal_access() p`)).p === false);
}

// ---------------------------------------------------------------------------
console.log("\n— who can see which workspace —");
// ---------------------------------------------------------------------------

await check("a client sees only their own workspaces", async () =>
  (await count(RETAINER, `select count(*)::int c from public.report_workspaces`)) === 2);

await check("one retainer client cannot see another's workspace", async () =>
  (await count(RETAINER,
    `select count(*)::int c from public.report_workspaces where id = '${WS_RIVAL}'`)) === 0);

await check("Elize sees only the workspace she is assigned to", async () =>
  (await count(ELIZE, `select count(*)::int c from public.report_workspaces`)) === 1);

await check("Nina sees every workspace", async () =>
  (await count(NINA, `select count(*)::int c from public.report_workspaces`)) === 5);

await check("report_can_edit: a retainer client cannot, their team can", async () =>
  (await one(RETAINER, `select public.report_can_edit('${WS_R}') e`)).e === false
  && (await one(ELIZE, `select public.report_can_edit('${WS_R}') e`)).e === true);

await check("report_can_edit: a self-serve client enters their own", async () =>
  (await one(MEMBER, `select public.report_can_edit('${WS_M}') e`)).e === true
  && (await one(CHIARA, `select public.report_can_edit('${WS_C}') e`)).e === true);

// ---------------------------------------------------------------------------
console.log("\n— entering figures, and reading back a draft —");
// ---------------------------------------------------------------------------

const MONTH = "2026-09-01";

await rejects("a retainer client cannot enter their own figures", () =>
  as(RETAINER, () => db.query(`
    insert into public.report_values (workspace_id, month, metric_key, value, entered_by)
    values ('${WS_R}', '${MONTH}', 'email_new_subscribers', 182, '${RETAINER}')`)),
  "row-level security");

await check("Elize enters a figure for the client she is assigned to", async () => {
  await as(ELIZE, () => db.query(`
    insert into public.report_values (workspace_id, month, metric_key, value, entered_by)
    values ('${WS_R}', '${MONTH}', 'email_new_subscribers', 182, '${ELIZE}')`));
  return true;
});

await check("Elize reads back the number she just entered, before publish", async () =>
  // The bug in the first draft of this schema: insert and update policies but
  // no select path to an unpublished month, so the entry screen would save a
  // figure and redisplay an empty box.
  (await one(ELIZE,
    `select value::int v from public.report_values where workspace_id = '${WS_R}'`)).v === 182);

await check("the retainer client cannot read it while the month is a draft", async () =>
  (await count(RETAINER,
    `select count(*)::int c from public.report_values where workspace_id = '${WS_R}'`)) === 0);

await check("a self-serve member reads their own figures with no publish at all", async () => {
  await as(MEMBER, () => db.query(`
    insert into public.report_values (workspace_id, month, metric_key, value, entered_by)
    values ('${WS_M}', '${MONTH}', 'email_new_subscribers', 64, '${MEMBER}')`));
  return (await count(MEMBER,
    `select count(*)::int c from public.report_values where workspace_id = '${WS_M}'`)) === 1;
});

await rejects("the same month-level figure cannot be stored twice", () =>
  as(ELIZE, () => db.query(`
    insert into public.report_values (workspace_id, month, metric_key, value, entered_by)
    values ('${WS_R}', '${MONTH}', 'email_new_subscribers', 200, '${ELIZE}')`)),
  "report_values_one_per_cell");

await rejects("a calculated metric cannot be stored", () =>
  as(ELIZE, () => db.query(`
    insert into public.report_values (workspace_id, month, metric_key, value, entered_by)
    values ('${WS_R}', '${MONTH}', 'email_unsubscribe_rate', 0.4, '${ELIZE}')`)),
  "worked out rather than stored");

await rejects("a pulled metric cannot be stored either", () =>
  as(ELIZE, () => db.query(`
    insert into public.report_values (workspace_id, month, metric_key, value, entered_by)
    values ('${WS_R}', '${MONTH}', 'leads_conversions_new_leads_from_ads', 12, '${ELIZE}')`)),
  "worked out rather than stored");

// ---------------------------------------------------------------------------
console.log("\n— entities —");
// ---------------------------------------------------------------------------

const OFFER = (await one(ELIZE, `
  insert into public.report_entities (workspace_id, entity_type, name, price, pricing_model, hourly_cost)
  values ('${WS_R}', 'offer', '1:1 Coaching Package', 2500, 'one_off', 75) returning id`)).id;

await check("a funnel links to an offer in the same workspace", async () => {
  const id = (await one(ELIZE, `
    insert into public.report_entities (workspace_id, entity_type, name, linked_offer_id)
    values ('${WS_R}', 'funnel', 'Lead magnet', '${OFFER}') returning id`)).id;
  return typeof id === "string";
});

await rejects("a funnel cannot link to an offer in another workspace", async () => {
  const other = (await one(NINA, `
    insert into public.report_entities (workspace_id, entity_type, name, price, pricing_model)
    values ('${WS_RIVAL}', 'offer', 'Rival offer', 100, 'one_off') returning id`)).id;
  return as(ELIZE, () => db.query(`
    insert into public.report_entities (workspace_id, entity_type, name, linked_offer_id)
    values ('${WS_R}', 'funnel', 'Crossed wires', '${other}')`));
}, "same workspace");

await rejects("a funnel cannot link to something that is not an offer", () =>
  as(ELIZE, () => db.query(`
    with f as (
      insert into public.report_entities (workspace_id, entity_type, name)
      values ('${WS_R}', 'funnel', 'First funnel') returning id
    )
    insert into public.report_entities (workspace_id, entity_type, name, linked_offer_id)
    select '${WS_R}', 'funnel', 'Second funnel', id from f`)),
  "only be linked to an offer");

await rejects("a non-offer cannot carry offer setup", () =>
  as(ELIZE, () => db.query(`
    insert into public.report_entities (workspace_id, entity_type, name, hourly_cost)
    values ('${WS_R}', 'funnel', 'Priced funnel', 50)`)),
  "report_entities_offer_fields");

// Units sold, not revenue: an offer's revenue is money received on the
// Financials rows linked to it since 13 November, so it is pulled and
// `report_values` refuses it — which the check below is about.
await check("a per-offer figure is stored against its offer", async () => {
  await as(ELIZE, () => db.query(`
    insert into public.report_values (workspace_id, month, metric_key, entity_id, value, entered_by)
    values ('${WS_R}', '${MONTH}', 'offers_units_sold', '${OFFER}', 6, '${ELIZE}')`));
  return (await one(ELIZE,
    `select value::int v from public.report_values where entity_id = '${OFFER}'`)).v === 6;
});

await rejects("and an offer's revenue is not one of them any more", () =>
  as(ELIZE, () => db.query(`
    insert into public.report_values (workspace_id, month, metric_key, entity_id, value, entered_by)
    values ('${WS_R}', '${MONTH}', 'offers_revenue_this_month', '${OFFER}', 10000, '${ELIZE}')`)),
  "is pulled");

// §5.6, Nina 16 November: "what they bought, by offer". Leads &
// Conversions is a category whose other figures are the month's, so this
// one row carries the whole design — with `entity_type` left null the
// guard below would refuse the save, and with it set to the wrong kind
// the figure would land on a funnel. Both are checked, because a seed
// value is the kind of thing a regeneration can quietly change.
await check("what the calls bought is stored against an offer", async () => {
  await as(ELIZE, () => db.query(`
    insert into public.report_values (workspace_id, month, metric_key, entity_id, value, entered_by)
    values ('${WS_R}', '${MONTH}', 'leads_conversions_sales_from_calls', '${OFFER}', 3, '${ELIZE}')`));
  return (await one(ELIZE,
    `select value::int v from public.report_values
      where metric_key = 'leads_conversions_sales_from_calls' and entity_id = '${OFFER}'`)).v === 3;
});

await rejects("and the revenue it is worth is worked out, never stored", () =>
  as(ELIZE, () => db.query(`
    insert into public.report_values (workspace_id, month, metric_key, entity_id, value, entered_by)
    values ('${WS_R}', '${MONTH}', 'leads_conversions_value_of_sales_from_calls', '${OFFER}', 12000, '${ELIZE}')`)),
  "is calc");

// The bespoke pair belongs to the MONTH, not to an offer: work priced per
// job has no offer row, which is the whole reason both figures are typed.
// With an entity_type on them by mistake the guard below would refuse the
// null-entity write that the breakdown actually makes.
await check("the bespoke line is stored against the month, not an offer", async () => {
  await as(ELIZE, () => db.query(`
    insert into public.report_values (workspace_id, month, metric_key, value, entered_by)
    values ('${WS_R}', '${MONTH}', 'leads_conversions_bespoke_sales_from_calls', 1, '${ELIZE}'),
           ('${WS_R}', '${MONTH}', 'leads_conversions_value_of_bespoke_sales_from_calls', 2400, '${ELIZE}')`));
  return (await one(ELIZE,
    `select value::int v from public.report_values
      where metric_key = 'leads_conversions_value_of_bespoke_sales_from_calls'
        and entity_id is null`)).v === 2400;
});

await rejects("a figure cannot be broken down by the wrong kind of thing", () =>
  as(ELIZE, () => db.query(`
    insert into public.report_values (workspace_id, month, metric_key, entity_id, value, entered_by)
    values ('${WS_R}', '${MONTH}', 'email_emails_sent', '${OFFER}', 12, '${ELIZE}')`)),
  "cannot be broken down by");

// ---------------------------------------------------------------------------
console.log("\n— publishing is Nina's alone (her decision, 30 Sep 2026) —");
// ---------------------------------------------------------------------------

await check("Elize opens the month as a draft", async () => {
  await as(ELIZE, () => db.query(
    `insert into public.report_periods (workspace_id, month) values ('${WS_R}', '${MONTH}')`));
  return true;
});

await rejects("Elize cannot publish by updating the period", () =>
  as(ELIZE, () => db.query(`
    update public.report_periods set published_at = now(), published_by = '${ELIZE}'
    where workspace_id = '${WS_R}' and month = '${MONTH}'`)),
  "Only an admin can publish");

await rejects("Elize cannot publish by inserting an already-published period", () =>
  as(ELIZE, () => db.query(`
    insert into public.report_periods (workspace_id, month, published_at, published_by)
    values ('${WS_R}', '2026-08-01', now(), '${ELIZE}')`)),
  "Only an admin can publish");

// Five: the two figures entered above, §5.6's sales from calls, and the
// bespoke pair, all added 16 November. The number is every value this
// month holds, so it moves whenever a test above stores another one — and
// it is written out rather than counted at run time because "the client
// reads what is there" would pass just as well against nothing at all.
await check("Nina publishes, and the client can then read the month", async () => {
  await as(NINA, () => db.query(`
    update public.report_periods set published_at = now(), published_by = '${NINA}'
    where workspace_id = '${WS_R}' and month = '${MONTH}'`));
  return (await count(RETAINER,
    `select count(*)::int c from public.report_values
     where workspace_id = '${WS_R}' and month = '${MONTH}'`)) === 5;
});

await check("publishing one month does not reveal another", async () => {
  await as(ELIZE, () => db.query(`
    insert into public.report_values (workspace_id, month, metric_key, value, entered_by)
    values ('${WS_R}', '2026-10-01', 'email_new_subscribers', 210, '${ELIZE}')`));
  return (await count(RETAINER,
    `select count(*)::int c from public.report_values
     where workspace_id = '${WS_R}' and month = '2026-10-01'`)) === 0;
});

// ---------------------------------------------------------------------------
console.log("\n— notes: §13's 'unreadable at database level' —");
// ---------------------------------------------------------------------------

await check("Elize writes a strategist note on a draft month", async () => {
  await as(ELIZE, () => db.query(`
    insert into public.report_notes (workspace_id, month, note_type, author_id, author_name, body)
    values ('${WS_R}', '2026-10-01', 'strategist', '${ELIZE}', 'Elize Barbieri',
            'Draft: new clients dipped, recommend relaunching the ad campaign.')`));
  return true;
});

await check("a retainer client reads zero strategist notes on an unpublished month", async () =>
  (await count(RETAINER, `
    select count(*)::int c from public.report_notes
    where workspace_id = '${WS_R}' and month = '2026-10-01' and note_type = 'strategist'`)) === 0);

await check("Elize reads back her own draft note", async () =>
  (await count(ELIZE, `
    select count(*)::int c from public.report_notes
    where workspace_id = '${WS_R}' and month = '2026-10-01'`)) === 1);

await check("Elize reads a colleague's draft note on an unpublished month", async () => {
  // Her own notes she can always read, because she wrote them. This is the
  // other half: a note Nina drafted, on a month nobody has published, which
  // Elize needs on screen to work from — and which reaches her through the
  // month gate rather than through authorship.
  await as(NINA, () => db.query(`
    insert into public.report_notes (workspace_id, month, category, note_type, author_id, author_name, body)
    values ('${WS_R}', '2026-10-01', 'ads', 'strategist', '${NINA}', 'Nina Oliver',
            'Draft: pause the awareness campaign.')`));
  return (await count(ELIZE, `
    select count(*)::int c from public.report_notes
    where month = '2026-10-01' and author_id = '${NINA}'`)) === 1;
});

await check("once the month is published the client reads the note", async () => {
  await as(NINA, () => db.query(`
    insert into public.report_periods (workspace_id, month, published_at, published_by)
    values ('${WS_R}', '2026-10-01', now(), '${NINA}')`));
  // Both of them: Elize's and Nina's. Publishing a month releases the whole
  // month's commentary, not whichever note happens to be first.
  return (await count(RETAINER, `
    select count(*)::int c from public.report_notes
    where workspace_id = '${WS_R}' and month = '2026-10-01' and note_type = 'strategist'`)) === 2;
});

await check("a retainer client can reply, and always reads their own reply", async () => {
  await as(RETAINER, () => db.query(`
    insert into public.report_notes (workspace_id, month, note_type, author_id, author_name, body)
    values ('${WS_R}', '2026-10-01', 'client_reply', '${RETAINER}', 'Bella Rossi',
            'Agreed — let us relaunch in week 2.')`));
  return (await count(RETAINER, `
    select count(*)::int c from public.report_notes
    where note_type = 'client_reply'`)) === 1;
});

// October is published above, so from 7 October two things refuse this and
// the published-month guard is the one that speaks: a BEFORE trigger runs
// ahead of the policy's WITH CHECK. Both messages are the right answer; the
// pair below is what keeps the RLS half honest, since a lock that happened
// to cover every case would hide its removal.
await rejects("a retainer client cannot write a strategist note on a published month", () =>
  as(RETAINER, () => db.query(`
    insert into public.report_notes (workspace_id, month, note_type, author_id, author_name, body)
    values ('${WS_R}', '2026-10-01', 'strategist', '${RETAINER}', 'Bella', 'I am my own strategist')`)),
  "That month is published");

await rejects("nor on a month with no lock on it — RLS is what refuses there", () =>
  as(RETAINER, () => db.query(`
    insert into public.report_notes (workspace_id, month, note_type, author_id, author_name, body)
    values ('${WS_R}', '2026-11-01', 'strategist', '${RETAINER}', 'Bella', 'I am my own strategist')`)),
  "row-level security");

await rejects("a self-serve member cannot write a strategist note about themselves", () =>
  as(MEMBER, () => db.query(`
    insert into public.report_notes (workspace_id, month, note_type, author_id, author_name, body)
    values ('${WS_M}', '${MONTH}', 'strategist', '${MEMBER}', 'Marco', 'Notes from my strategist')`)),
  "row-level security");

await check("a member writes their own reflection", async () => {
  await as(MEMBER, () => db.query(`
    insert into public.report_notes (workspace_id, month, note_type, author_id, author_name, body)
    values ('${WS_M}', '${MONTH}', 'reflection', '${MEMBER}', 'Marco', 'Quiet month, good margins.')`));
  return (await count(MEMBER, `select count(*)::int c from public.report_notes`)) === 1;
});

await check("an author can revise their own wording", async () => {
  await as(MEMBER, () => db.query(`
    update public.report_notes set body = 'Quiet month, excellent margins.'
    where workspace_id = '${WS_M}'`));
  return (await one(MEMBER,
    `select body from public.report_notes where workspace_id = '${WS_M}'`)).body
    === "Quiet month, excellent margins.";
});

await rejects("an author cannot change what kind of note it is", () =>
  as(MEMBER, () => db.query(
    `update public.report_notes set note_type = 'strategist' where workspace_id = '${WS_M}'`)),
  "what it is and who wrote it cannot");

await rejects("a fourth objective for one month is refused", () =>
  as(MEMBER, () => db.query(`
    insert into public.report_notes (workspace_id, month, note_type, author_id, author_name, body, position)
    values
      ('${WS_M}', '${MONTH}', 'objective', '${MEMBER}', 'Marco', 'One', 1),
      ('${WS_M}', '${MONTH}', 'objective', '${MEMBER}', 'Marco', 'Two', 2),
      ('${WS_M}', '${MONTH}', 'objective', '${MEMBER}', 'Marco', 'Three', 3),
      ('${WS_M}', '${MONTH}', 'objective', '${MEMBER}', 'Marco', 'Four', 4)`)),
  "report_notes_position_range");

// ---------------------------------------------------------------------------
console.log("\n— targets and benchmarks —");
// ---------------------------------------------------------------------------

await check("Allegro sets a retainer client's targets (§7)", async () => {
  await as(ELIZE, () => db.query(`
    insert into public.report_targets (workspace_id, metric_key, target_value)
    values ('${WS_R}', 'email_new_subscribers', 250)`));
  await as(ELIZE, () => db.query(`
    insert into public.report_targets (workspace_id, metric_key, month, target_value)
    values ('${WS_R}', 'email_new_subscribers', '2026-11-01', 300)`));
  return true;
});

await check("a standing target is visible to the client straight away", async () =>
  (await count(RETAINER,
    `select count(*)::int c from public.report_targets where month is null`)) === 1);

await check("a target for an unpublished month is not", async () =>
  (await count(RETAINER,
    `select count(*)::int c from public.report_targets where month = '2026-11-01'`)) === 0);

await rejects("a retainer client cannot set their own target", () =>
  as(RETAINER, () => db.query(`
    insert into public.report_targets (workspace_id, metric_key, target_value)
    values ('${WS_R}', 'email_emails_sent', 40)`)),
  "row-level security");

await check("an aOS member sets their own targets (§7)", async () => {
  await as(MEMBER, () => db.query(`
    insert into public.report_targets (workspace_id, metric_key, target_value)
    values ('${WS_M}', 'email_new_subscribers', 100)`));
  return (await count(MEMBER, `select count(*)::int c from public.report_targets`)) === 1;
});

await rejects("two standing targets for the same metric collide", () =>
  as(MEMBER, () => db.query(`
    insert into public.report_targets (workspace_id, metric_key, target_value)
    values ('${WS_M}', 'email_new_subscribers', 120)`)),
  "report_targets_one_per_cell");

// ---------------------------------------------------------------------------
console.log("\n— the admin-only columns, and the service role —");
// ---------------------------------------------------------------------------

await rejects("an editor cannot change a workspace's kind", () =>
  as(ELIZE, () => db.query(
    `update public.report_workspaces set kind = 'aos_member' where id = '${WS_R}'`)),
  "Only an admin can change");

await rejects("an editor cannot move a workspace to another owner", () =>
  as(ELIZE, () => db.query(
    `update public.report_workspaces set owner_user_id = '${ELIZE}' where id = '${WS_R}'`)),
  "Only an admin can change");

await rejects("a Chiarezza attendee cannot extend their own access", () =>
  as(CHIARA, () => db.query(
    `update public.report_workspaces set access_end_date = '2027-12-01' where id = '${WS_C}'`)),
  "Only an admin can change");

await check("an editor can still set the things that are theirs", async () => {
  await as(MEMBER, () => db.query(`
    update public.report_workspaces
    set hidden_categories = '{trial_reels,ads}', benchmark_country = 'United Kingdom'
    where id = '${WS_M}'`));
  const r = await one(MEMBER,
    `select array_length(hidden_categories, 1) n, benchmark_country c from public.report_workspaces where id = '${WS_M}'`);
  return r.n === 2 && r.c === "United Kingdom";
});

await check("the service role — no uid at all — can run the Chiarezza expiry sweep", async () => {
  // The guard admits `auth.uid() is null` for exactly this. A guard admitting
  // only is_portal_admin() refuses the cron, which is how the day-7 pairing
  // flag went unset in production for three weeks.
  await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  await db.query(
    `update public.report_workspaces set access_end_date = '2026-09-29' where id = '${WS_C}'`);
  const r = await db.query(
    `select access_end_date::text d from public.report_workspaces where id = '${WS_C}'`);
  return r.rows[0].d === "2026-09-29";
});

await check("an expired Chiarezza login reaches nothing", async () => {
  // Expiry is a database fact, not a screen that stops rendering (§13 asks
  // for both). access_end_date is now in the past.
  const ws = await count(CHIARA, `select count(*)::int c from public.report_workspaces`);
  const canView = (await one(CHIARA, `select public.report_can_view('${WS_C}') v`)).v;
  return ws === 0 && canView === false;
});

await check("their data is kept, not deleted (§2)", async () =>
  (await count(NINA, `select count(*)::int c from public.report_workspaces where id = '${WS_C}'`)) === 1);

// ---------------------------------------------------------------------------
console.log("\n— cancellation (CLAUDE.md rule 7) —");
// ---------------------------------------------------------------------------

await check("a cancelled aOS member loses their reporting access too", async () => {
  // For a member, reporting is one more area of the membership, so it goes
  // when the membership does. Found while writing the routing resolver: this
  // is the one place report_can_view() has to consult has_portal_access(),
  // and it would otherwise have let a cancelled member keep reading.
  const before = await count(MEMBER, `select count(*)::int c from public.report_values`);
  await as(NINA, () => db.query(
    `update public.members set status = 'cancelled' where id = '${MEMBER}'`));
  const after = await count(MEMBER, `select count(*)::int c from public.report_values`);
  const canView = (await one(MEMBER, `select public.report_can_view('${WS_M}') v`)).v;
  return before === 1 && after === 0 && canView === false;
});

await check("their figures are kept, and Nina still reads them", async () =>
  (await count(NINA,
    `select count(*)::int c from public.report_values where workspace_id = '${WS_M}'`)) === 1);

await check("rejoining restores it, same row", async () => {
  await as(NINA, () => db.query(
    `update public.members set status = 'onboarding' where id = '${MEMBER}'`));
  return (await count(MEMBER, `select count(*)::int c from public.report_values`)) === 1;
});

await check("a retainer client has no membership to lose", async () =>
  // No members row at all, so has_portal_access() is false for them always.
  // If the new clause were not scoped to kind, this would be zero.
  (await count(RETAINER, `select count(*)::int c from public.report_workspaces`)) === 2);

await check("Elize's assignment is not a membership either", async () =>
  (await count(ELIZE, `select count(*)::int c from public.report_workspaces`)) === 1);

// ---------------------------------------------------------------------------
console.log("\n— launches —");
// ---------------------------------------------------------------------------

const LAUNCH = (await one(ELIZE, `
  insert into public.report_launches (workspace_id, name, offer_entity_id, status, goal_good, goal_better, goal_best)
  values ('${WS_R}', 'Signature Course', '${OFFER}', 'live', 10, 20, 30) returning id`)).id;

await rejects("goals have to ascend", () =>
  as(ELIZE, () => db.query(`
    insert into public.report_launches (workspace_id, name, goal_good, goal_better)
    values ('${WS_R}', 'Backwards', 30, 10)`)),
  "report_launches_goals_ascend");

await check("the retainer client cannot see an unpublished launch", async () =>
  (await count(RETAINER, `select count(*)::int c from public.report_launches`)) === 0);

await rejects("Elize cannot publish a launch either", () =>
  as(ELIZE, () => db.query(
    `update public.report_launches set published_at = now(), published_by = '${ELIZE}' where id = '${LAUNCH}'`)),
  "Only an admin can publish");

await check("once Nina publishes it, the client sees it and its stages", async () => {
  await as(ELIZE, () => db.query(`
    insert into public.report_launch_stages (launch_id, position, stage_type, name, is_main_selling_stage)
    values ('${LAUNCH}', 1, 'challenge', 'Challenge', true)`));
  await as(NINA, () => db.query(
    `update public.report_launches set published_at = now(), published_by = '${NINA}' where id = '${LAUNCH}'`));
  return (await count(RETAINER, `select count(*)::int c from public.report_launches`)) === 1
    && (await count(RETAINER, `select count(*)::int c from public.report_launch_stages`)) === 1;
});

// From 8 October two things refuse this on a PUBLISHED launch, and the
// published-launch guard speaks first — a BEFORE trigger runs ahead of the
// index. Both are the right answer; the pair below is what keeps the index
// honest, since a lock that happened to cover every case would hide its
// removal. LAUNCH was published by the check above.
await rejects("a published launch refuses a new stage at all", () =>
  as(ELIZE, () => db.query(`
    insert into public.report_launch_stages (launch_id, position, stage_type, name, is_main_selling_stage)
    values ('${LAUNCH}', 2, 'masterclass', 'Masterclass', true)`)),
  "launch report is published");

await rejects("and on a draft one, only one stage can be the main selling stage", async () => {
  const draft = await as(NINA, () => db.query(`
    insert into public.report_launches (workspace_id, name)
    values ('${WS_R}', 'A draft launch') returning id`));
  const id = draft.rows[0].id;
  await as(ELIZE, () => db.query(`
    insert into public.report_launch_stages (launch_id, position, stage_type, name, is_main_selling_stage)
    values ('${id}', 1, 'challenge', 'Challenge', true)`));
  return as(ELIZE, () => db.query(`
    insert into public.report_launch_stages (launch_id, position, stage_type, name, is_main_selling_stage)
    values ('${id}', 2, 'masterclass', 'Masterclass', true)`));
}, "report_launch_stages_one_main");

await rejects("a non-launch metric cannot be stored as a launch figure", () =>
  as(ELIZE, () => db.query(`
    insert into public.report_launch_values (launch_id, metric_key, value)
    values ('${LAUNCH}', 'email_emails_sent', 12)`)),
  "not a launch metric");

await rejects("a launch figure cannot point at another launch's stage", async () => {
  const other = (await one(ELIZE, `
    insert into public.report_launches (workspace_id, name) values ('${WS_R}', 'Other') returning id`)).id;
  const stage = (await one(ELIZE, `
    insert into public.report_launch_stages (launch_id, position, stage_type, name)
    values ('${other}', 1, 'webinar', 'Webinar') returning id`)).id;
  return as(ELIZE, () => db.query(`
    insert into public.report_launch_values (launch_id, stage_id, metric_key, value)
    values ('${LAUNCH}', '${stage}', 'launches_sign_ups', 250)`));
}, "belongs to a different launch");

// ---------------------------------------------------------------------------
console.log("\n— CSV audit and reminders —");
// ---------------------------------------------------------------------------

await check("an editor records what an import filled", async () => {
  await as(ELIZE, () => db.query(`
    insert into public.report_csv_imports (workspace_id, file_name, platform, month, uploaded_by, fields_filled)
    values ('${WS_R}', 'meta-content-sep.csv', 'meta_content', '${MONTH}', '${ELIZE}',
            '{social_media_views,social_media_saves}')`));
  return (await count(ELIZE, `select count(*)::int c from public.report_csv_imports`)) === 1;
});

await check("an editor cannot delete or rewrite the record of an import", async () => {
  // Note the shape of the refusal: with no DELETE or UPDATE policy, Postgres
  // matches no rows rather than raising. The statement succeeds and changes
  // nothing, which is why this is asserted on the row afterwards and not on
  // an exception — an "it threw" test here would have passed for the wrong
  // reason, or rather, would have failed while the behaviour was correct.
  await as(ELIZE, () => db.query(
    `delete from public.report_csv_imports where workspace_id = '${WS_R}'`));
  await as(ELIZE, () => db.query(
    `update public.report_csv_imports set file_name = 'something-else.csv'
     where workspace_id = '${WS_R}'`));

  const rows = await as(ELIZE, () => db.query(
    `select file_name from public.report_csv_imports where workspace_id = '${WS_R}'`));
  return rows.rows.length === 1 && rows.rows[0].file_name === "meta-content-sep.csv";
});

await check("the reminder log is not readable by a client", async () => {
  await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  await db.query(
    `insert into public.report_reminders (workspace_id, month, reminder) values ('${WS_M}', '${MONTH}', 1)`);
  return (await count(MEMBER, `select count(*)::int c from public.report_reminders`)) === 0
    && (await count(NINA, `select count(*)::int c from public.report_reminders`)) === 1;
});

await rejects("the same reminder cannot be logged twice", async () => {
  await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  return db.query(
    `insert into public.report_reminders (workspace_id, month, reminder) values ('${WS_M}', '${MONTH}', 1)`);
}, "report_reminders_workspace_id_month_reminder_key");

// The panel's derived-figure rule (Dom, 7 Oct 2026) is a map of metric key
// to metric key, living in a TypeScript module that has no sight of the
// metric list. A typo in it is not an error anywhere — it is a sentence
// that quietly never gets suppressed, or one that quietly disappears. This
// is the only place the two can be put side by side.
const { DERIVED_FROM, PULLED_FROM, PULLED_FROM_NOTHING } = await import(
  "../../src/lib/reporting/highlights.ts"
);

await check("every derived-figure pair is a real metric that reaches a panel", async () => {
  const keys = [...Object.entries(DERIVED_FROM).flat(), ...Object.entries(PULLED_FROM).flat()];
  const found = await db.query(`
    select key, entity_type, good_direction from public.report_metrics
     where key = any($1)`, [keys]);

  const byKey = new Map(found.rows.map((r) => [r.key, r]));
  const problems = [];
  for (const key of keys) {
    const metric = byKey.get(key);
    if (!metric) { problems.push(`${key}: no such metric`); continue; }
    // The Overview feeds the panels `entity_type === null` metrics whose
    // direction is not 'none'. A pair involving anything else can never
    // fire, so it is dead weight pretending to be a rule — EXCEPT a
    // pulled figure's source, which is named to document the link even
    // where it cannot collide (`ads_leads` is per campaign).
    const isPulledSource = Object.values(PULLED_FROM).includes(key);
    if (metric.entity_type !== null && !isPulledSource) {
      problems.push(`${key}: per-${metric.entity_type}, never reaches a panel`);
    }
    if (metric.good_direction === "none") problems.push(`${key}: good_direction 'none', never gets a sentence`);
  }
  if (problems.length) console.log("   ", problems.join("\n    "));
  return problems.length === 0;
});

await check("every pulled pair matches what the metric list says is pulled", async () => {
  // `PULLED_FROM` says "this figure IS that one", and the metric list is
  // the only thing that knows which figures are copies. A pair naming a
  // metric that is not `pulled` would be suppressing a real second piece
  // of news.
  const found = await db.query(`
    select key, input_type from public.report_metrics where key = any($1)`,
    [Object.keys(PULLED_FROM)]);

  const problems = [];
  for (const [copy, source] of Object.entries(PULLED_FROM)) {
    const row = found.rows.find((r) => r.key === copy);
    if (!row) problems.push(`${copy}: no such metric`);
    else if (row.input_type !== "pulled") problems.push(`${copy}: is '${row.input_type}', not 'pulled'`);
    if (copy === source) problems.push(`${copy}: pulled from itself`);
  }

  // And every `pulled` metric that CAN reach a panel is in the map —
  // which is how the Financials/Offers pair was missed in the first place.
  const pulled = await db.query(`
    select key from public.report_metrics
     where input_type = 'pulled' and entity_type is null and good_direction <> 'none'`);
  for (const row of pulled.rows) {
    if (!(row.key in PULLED_FROM) && !PULLED_FROM_NOTHING.has(row.key)) {
      problems.push(`${row.key}: pulled, reaches a panel, not in the map`);
    }
  }

  if (problems.length) console.log("   ", problems.join("\n    "));
  return problems.length === 0;
});

await check("the launch-covers bucket exists, private, images only", async () => {
  // The plan said the bucket goes in a migration with an assertion here,
  // because "anything that has to be done in a dashboard is a step that
  // can silently not happen" — and a bucket that silently did not happen
  // looks exactly like an upload that silently fails.
  const bucket = await db.query(`
    select public, file_size_limit, allowed_mime_types
      from storage.buckets where id = 'launch-covers'`);
  if (bucket.rows.length === 0) {
    console.log("    no launch-covers bucket");
    return false;
  }
  const [row] = bucket.rows;
  const problems = [];
  if (row.public) problems.push("the bucket is PUBLIC — a draft launch's cover would be readable by anyone with the URL");
  if (Number(row.file_size_limit) !== 5242880) problems.push(`size limit is ${row.file_size_limit}, expected 5242880`);
  const types = [...(row.allowed_mime_types ?? [])].sort().join(",");
  if (types !== "image/jpeg,image/png,image/webp") problems.push(`mime types are ${types}`);

  // And it is guarded by policies rather than left open.
  const policies = await db.query(`
    select policyname from pg_policies
     where schemaname = 'storage' and tablename = 'objects'
       and policyname like 'launch_covers_%'`);
  const names = policies.rows.map((r) => r.policyname).sort();
  for (const needed of ["launch_covers_delete", "launch_covers_read", "launch_covers_update", "launch_covers_write"]) {
    if (!names.includes(needed)) problems.push(`no ${needed} policy`);
  }

  if (problems.length) console.log("   ", problems.join("\n    "));
  return problems.length === 0;
});

// ---------------------------------------------------------------------------
console.log("\n— ending a retainer client's access (29 October) —");
//
// There was no way to stop a reporting login at all: cancel_member() needs a
// members row a retainer client deliberately lacks, access_end_date is
// constrained to Chiarezza, and unassign_report_team_member only deletes team
// grants. The grant row is now the record — marked revoked, never deleted.
// ---------------------------------------------------------------------------

// Rival Ltd is the one used here, so ending its access cannot disturb Bella
// Ltd, which the rest of this file leans on.
await as(NINA, () => db.query(`
  insert into public.report_periods (workspace_id, month, published_at, published_by)
  values ('${WS_RIVAL}', '${MONTH}', now(), '${NINA}')`));
await as(NINA, () => db.query(`
  insert into public.report_values (workspace_id, month, metric_key, value, entered_by)
  values ('${WS_RIVAL}', '${MONTH}', 'email_new_subscribers', 404, '${NINA}')`));

await check("before it ends, the client reads their published month", async () =>
  (await count(RIVAL,
    `select count(*)::int c from public.report_values where workspace_id = '${WS_RIVAL}'`)) === 1);

await rejects("a non-admin cannot end anybody's access", () =>
  as(ELIZE, () => db.query(
    `select public.end_report_client_access('${WS_RIVAL}', '${RIVAL}')`)),
  "Only an admin");

await rejects("the client cannot end their own, either", () =>
  as(RIVAL, () => db.query(
    `select public.end_report_client_access('${WS_RIVAL}', '${RIVAL}')`)),
  "Only an admin");

await rejects("an aos_member workspace points at cancelling the membership", () =>
  as(NINA, () => db.query(
    `select public.end_report_client_access('${WS_M}', '${MEMBER}')`)),
  "cancel the membership");

await rejects("a Chiarezza workspace points at the access end date", () =>
  as(NINA, () => db.query(
    `select public.end_report_client_access('${WS_C}', '${CHIARA}')`)),
  "set the access end date");

await rejects("a team assignment is removed, not ended", () =>
  as(NINA, () => db.query(
    `select public.end_report_client_access('${WS_R}', '${ELIZE}')`)),
  "team assignment");

await rejects("a login with no grant on the workspace", () =>
  as(NINA, () => db.query(
    `select public.end_report_client_access('${WS_RIVAL}', '${CHIARA}')`)),
  "no grant on this workspace");

await check("Nina ends it, and the row records who and when", async () => {
  await one(NINA, `select public.end_report_client_access('${WS_RIVAL}', '${RIVAL}')`);
  const row = await one(NINA, `
    select revoked_at is not null as ended, revoked_by::text as by, display_name
      from public.report_access
     where workspace_id = '${WS_RIVAL}' and user_id = '${RIVAL}'`);
  return row.ended === true && row.by === NINA && row.display_name === "Rival";
});

await check("the client now reaches nothing", async () =>
  (await count(RIVAL,
    `select count(*)::int c from public.report_values where workspace_id = '${WS_RIVAL}'`)) === 0);

await check("…not their workspace either", async () =>
  (await count(RIVAL,
    `select count(*)::int c from public.report_workspaces where id = '${WS_RIVAL}'`)) === 0);

await check("report_can_view and report_can_edit both say no", async () => {
  const r = await one(RIVAL, `
    select public.report_can_view('${WS_RIVAL}') v,
           public.report_can_edit('${WS_RIVAL}') e`);
  return r.v === false && r.e === false;
});

await check("every figure and every month is still there", async () => {
  // The whole point of revoking rather than deleting. Read as Nina, because
  // these are hers to keep.
  const values = await count(NINA,
    `select count(*)::int c from public.report_values where workspace_id = '${WS_RIVAL}'`);
  const periods = await count(NINA,
    `select count(*)::int c from public.report_periods where workspace_id = '${WS_RIVAL}'`);
  return values === 1 && periods === 1;
});

await check("the grant is kept, so the event is on the record", async () =>
  (await count(NINA,
    `select count(*)::int c from public.report_access
      where workspace_id = '${WS_RIVAL}' and user_id = '${RIVAL}'`)) === 1);

await rejects("it cannot be ended twice", () =>
  as(NINA, () => db.query(
    `select public.end_report_client_access('${WS_RIVAL}', '${RIVAL}')`)),
  "already ended");

await check("a team assignment on the same workspace is untouched", async () => {
  // Allegro keeps working on the data after the client has gone, the same
  // way a team grant outlives a Chiarezza window.
  await one(NINA, `select public.assign_report_team_member('${WS_RIVAL}', '${ELIZE}', 'Elize Barbieri')`);
  return (await one(ELIZE, `select public.report_can_edit('${WS_RIVAL}') e`)).e === true;
});

await check("a revoked grant is never permission, whatever its role", async () => {
  // `report_can_edit` carries the same `revoked_at is null` line as
  // `report_can_view`, and for a RETAINER client it is unreachable: that
  // helper is already false for them, by §2's design. So a mutation deleting
  // it broke nothing, and the line looked tested when it was not.
  //
  // The invariant is "a revoked row is not access", not "a revoked client row
  // is not access". `end_report_client_access()` refuses a team assignment,
  // so this state is reached by hand — which an admin can do, because
  // `report_access_all_admin` is `for all`. The day revoking is extended to
  // team grants or to Chiarezza, the helper is already right.
  await as(NINA, () => db.query(`
    update public.report_access set revoked_at = now(), revoked_by = '${NINA}'
     where workspace_id = '${WS_RIVAL}' and user_id = '${ELIZE}'`));

  const r = await one(ELIZE, `
    select public.report_can_view('${WS_RIVAL}') v,
           public.report_can_edit('${WS_RIVAL}') e`);

  // Put it back: the check above about Elize outliving the client must not
  // depend on which order these two ran in.
  await as(NINA, () => db.query(`
    update public.report_access set revoked_at = null, revoked_by = null
     where workspace_id = '${WS_RIVAL}' and user_id = '${ELIZE}'`));

  return r.v === false && r.e === false;
});

// The positive control is not optional here. Both of these first went in
// above "a team assignment on the same workspace is untouched" — the check
// that gives Elize her grant on Rival Ltd — so the revoked case passed
// against a user with no grant at all, which is no test. This pair runs
// after it, and the live case is what proves the fixture is really there.
await check("a revoked team grant is not a team assignment either", async () => {
  // The same invariant one helper further on. `report_is_team` is what
  // `report_notes_write` is written in terms of, so without this a revoked
  // team row would still be allowed to write notes on the workspace.
  await as(NINA, () => db.query(`
    update public.report_access set revoked_at = now(), revoked_by = '${NINA}'
     where workspace_id = '${WS_RIVAL}' and user_id = '${ELIZE}'`));

  const r = await one(ELIZE, `select public.report_is_team('${WS_RIVAL}') t`);

  await as(NINA, () => db.query(`
    update public.report_access set revoked_at = null, revoked_by = null
     where workspace_id = '${WS_RIVAL}' and user_id = '${ELIZE}'`));

  return r.t === false;
});

await check("a live team grant still is one", async () =>
  (await one(ELIZE, `select public.report_is_team('${WS_RIVAL}') t`)).t === true);

await check("Bella Ltd is unaffected — one client's end is not everyone's", async () =>
  (await one(RETAINER, `select public.report_can_view('${WS_R}') v`)).v === true);

console.log("\n— and giving it back (30 October) —");
//
// The grant row is unique on (workspace_id, user_id), so while the revoked
// row is there nothing can grant that person this workspace again. Restoring
// the row they already have is the only way back that keeps their months.
// ---------------------------------------------------------------------------

await rejects("a non-admin cannot restore anybody's access", () =>
  as(ELIZE, () => db.query(
    `select public.restore_report_client_access('${WS_RIVAL}', '${RIVAL}')`)),
  "Only an admin");

await rejects("the client cannot restore their own", () =>
  as(RIVAL, () => db.query(
    `select public.restore_report_client_access('${WS_RIVAL}', '${RIVAL}')`)),
  "Only an admin");

await rejects("an aos_member workspace points at reinstating the membership", () =>
  as(NINA, () => db.query(
    `select public.restore_report_client_access('${WS_M}', '${MEMBER}')`)),
  "reinstate the membership");

await rejects("a Chiarezza workspace points at the access end date", () =>
  as(NINA, () => db.query(
    `select public.restore_report_client_access('${WS_C}', '${CHIARA}')`)),
  "set the access end date");

await rejects("a team assignment is not restored here either", () =>
  as(NINA, () => db.query(
    `select public.restore_report_client_access('${WS_RIVAL}', '${ELIZE}')`)),
  "not ended or restored here");

await rejects("a login with no grant on the workspace", () =>
  as(NINA, () => db.query(
    `select public.restore_report_client_access('${WS_RIVAL}', '${MEMBER}')`)),
  "no grant on this workspace");

await rejects("a client whose access is live has nothing to restore", () =>
  as(NINA, () => db.query(
    `select public.restore_report_client_access('${WS_R}', '${RETAINER}')`)),
  "has not been ended");

await check("Nina restores it, and the flag is cleared", async () => {
  await one(NINA, `select public.restore_report_client_access('${WS_RIVAL}', '${RIVAL}')`);
  const row = await one(NINA, `
    select revoked_at, revoked_by from public.report_access
     where workspace_id = '${WS_RIVAL}' and user_id = '${RIVAL}'`);
  return row.revoked_at === null && row.revoked_by === null;
});

await check("and they read their own month again", async () =>
  (await count(RIVAL,
    `select count(*)::int c from public.report_values where workspace_id = '${WS_RIVAL}'`)) === 1);

await check("report_can_view says yes again", async () =>
  (await one(RIVAL, `select public.report_can_view('${WS_RIVAL}') v`)).v === true);

await rejects("it cannot be restored twice", () =>
  as(NINA, () => db.query(
    `select public.restore_report_client_access('${WS_RIVAL}', '${RIVAL}')`)),
  "has not been ended");

await check("both the ending and the restoring are on the record", async () => {
  // The point of the events table. `revoked_at` is cleared now, so without
  // this there would be nothing anywhere to say the client was ever cut off.
  const rows = await as(NINA, () => db.query(`
    select action, actor_name from public.report_access_events
     where workspace_id = '${WS_RIVAL}' and user_id = '${RIVAL}'
     order by created_at, action desc`));
  return (
    rows.rows.length === 2 &&
    rows.rows[0].action === "ended" &&
    rows.rows[1].action === "restored" &&
    rows.rows.every((r) => r.actor_name === "Nina Oliver")
  );
});

await check("the client cannot read the record of it", async () =>
  (await count(RIVAL,
    `select count(*)::int c from public.report_access_events`)) === 0);

await check("it can be ended again, and that is a third event", async () => {
  await one(NINA, `select public.end_report_client_access('${WS_RIVAL}', '${RIVAL}')`);
  const c = await count(NINA, `
    select count(*)::int c from public.report_access_events
     where workspace_id = '${WS_RIVAL}' and user_id = '${RIVAL}'`);
  // Put it back, so the file ends with the client able to read their report.
  await one(NINA, `select public.restore_report_client_access('${WS_RIVAL}', '${RIVAL}')`);
  return c === 3;
});

/**
 * `LEVEL_METRICS` is a named list, not a pattern, because whether a
 * figure is a level is a judgement about what it means — monthly
 * recurring revenue looks like every other currency figure, and summing
 * twelve months of it gives twelve times the run rate.
 *
 * A named list rots differently from a pattern: rename a metric and the
 * list goes quietly stale, the figure starts being summed again, and
 * nothing fails. This is what stops that.
 */
await check("every figure the year grid calls a level still exists", async () => {
  const { LEVEL_METRICS } = await import("../../src/lib/reporting/year-table.ts");
  const { rows } = await as(NINA, () => db.query(`select key from public.report_metrics`));
  const known = new Set(rows.map((r) => r.key));
  const missing = [...LEVEL_METRICS].filter((key) => !known.has(key));
  return missing.length === 0 && LEVEL_METRICS.size >= 9 ? true : { missing, size: LEVEL_METRICS.size };
});

/**
 * The same guard, for the per-unit list — and the same reason. "£12 cost
 * per lead in January plus £15 in February is £27" is the lie it stops,
 * and a rename would start it again silently.
 */
await check("every figure the year grid calls a per-unit average still exists", async () => {
  const { PER_UNIT_METRICS } = await import("../../src/lib/reporting/year-table.ts");
  const { rows } = await as(NINA, () => db.query(`select key from public.report_metrics`));
  const known = new Set(rows.map((r) => r.key));
  const missing = [...PER_UNIT_METRICS].filter((key) => !known.has(key));
  return missing.length === 0 && PER_UNIT_METRICS.size >= 20
    ? true
    : { missing, size: PER_UNIT_METRICS.size };
});

/**
 * **Every figure whose formula is a division is in one of the two lists
 * or averages by its unit.** The lists are judgements, so they cannot be
 * derived — but a NEW metric whose formula says "÷" and whose unit sums
 * is exactly the shape of the bug, and this is what notices.
 *
 * The exceptions are named, with the reason each is a real total.
 */
const DIVIDES_BUT_TOTALS = new Set([
  // "Purchases × linked offer price" over a month, then "÷ landing page
  // views" is the row below it — this one is a multiplication.
  "funnels_funnel_revenue",
  // Hours × hourly cost: a cost, and a year of costs is a year's costs.
  "offers_delivery_cost",
  // Sales goal ÷ conversion rate: a plan for one launch, not a flow. It
  // is only ever read on the launch it belongs to.
  "launches_live_attendees_needed",
  "launches_sign_ups_needed",
  // Ad budget ÷ target cost per sign-up: the same kind of thing as the
  // two above it. A plan for one launch's ad spend, read only on that
  // launch, and never a flow that a year could add up.
  "launches_ad_sign_ups_needed",
]);

await check("a new divided figure cannot quietly be summed over the year", async () => {
  const { LEVEL_METRICS, PER_UNIT_METRICS } = await import("../../src/lib/reporting/year-table.ts");
  const { rows } = await as(
    NINA,
    () => db.query(`select key, unit, formula from public.report_metrics where formula is not null`),
  );
  const averagedUnit = new Set(["percent", "ratio", "months"]);
  const summed = rows.filter(
    (r) =>
      /÷/.test(r.formula) &&
      !averagedUnit.has(r.unit) &&
      !LEVEL_METRICS.has(r.key) &&
      !PER_UNIT_METRICS.has(r.key) &&
      !DIVIDES_BUT_TOTALS.has(r.key),
  );
  return summed.length === 0 ? true : summed.map((r) => `${r.key} (${r.unit}): ${r.formula}`);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
