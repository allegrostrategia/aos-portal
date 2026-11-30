/**
 * Four fake people and two fake businesses, on the local stack.
 *
 *   npx supabase start && node scripts/seed-test-db.mjs
 *
 * **Nobody here is real.** The browser tests sign in as these accounts and
 * nothing else — not Nina's login, not Dom's, not Test Client's. The local
 * stack is the only database this will talk to: `assertLocal()` refuses
 * anything else, and that guard is the point rather than a formality,
 * because a seed script pointed at production would create accounts on it.
 *
 * Re-runnable. It clears what it made and makes it again, so one run
 * cannot colour the next — the trap that cost three mutation-test rounds
 * this week was fixtures that already looked like the expected answer.
 */
import { execFileSync } from "node:child_process";

const ROOT = new URL("..", import.meta.url).pathname;
const DB_CONTAINER = "supabase_db_aos-portal";

export const PEOPLE = {
  nina: { email: "nina@aos.test", password: "test-password-nina", name: "Nina Test" },
  elize: { email: "elize@aos.test", password: "test-password-elize", name: "Elize Test" },
  client: { email: "client@aos.test", password: "test-password-client", name: "Bella Test" },
  member: { email: "member@aos.test", password: "test-password-member", name: "Ruth Test" },
};

export const RETAINER = "Northwind Studio";
export const SELF_SERVE = "Ruth Test Coaching";
// October carries no seeded figures: it is here because a test needs a
// month AFTER the published one to enter money into, now that what came
// in cannot run ahead of the month being entered.
export const MONTHS = {
  jul: "2026-07-01",
  aug: "2026-08-01",
  sep: "2026-09-01",
  oct: "2026-10-01",
};

export function localConfig() {
  const status = JSON.parse(
    execFileSync("npx", ["supabase", "status", "-o", "json"], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }),
  );
  return { url: status.API_URL, anonKey: status.ANON_KEY, serviceKey: status.SERVICE_ROLE_KEY };
}

/**
 * The guard.
 *
 * Asked as "is this the local stack" rather than "is this the live
 * project", because the first has one answer and the second needs a list
 * somebody has to remember to keep up to date.
 */
export function assertLocal(url) {
  const host = new URL(url).hostname;
  if (host !== "127.0.0.1" && host !== "localhost") {
    throw new Error(
      `Refusing to touch ${url}. This runs against the local Supabase stack only ` +
        `(npx supabase start). Nothing here may reach a cloud project, least of all the live one.`,
    );
  }
  return url;
}

/** SQL straight into the stack's own Postgres. No driver dependency. */
export function sql(text) {
  return execFileSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-tAq"], {
    input: text,
    encoding: "utf8",
  }).trim();
}

/** One value back, for `select ... ;` */
function one(text) {
  const out = sql(text);
  return out.split("\n").filter(Boolean).at(-1) ?? "";
}

async function admin(config, path, init = {}) {
  const response = await fetch(`${config.url}${path}`, {
    ...init,
    headers: {
      apikey: config.serviceKey,
      Authorization: `Bearer ${config.serviceKey}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`${init.method ?? "GET"} ${path} → ${response.status}: ${body.slice(0, 300)}`);
  }
  return body ? JSON.parse(body) : null;
}

async function upsertUser(config, person) {
  const page = await admin(config, "/auth/v1/admin/users?page=1&per_page=200");
  const existing = (page.users ?? page).find((u) => u.email === person.email);
  if (existing) {
    await admin(config, `/auth/v1/admin/users/${existing.id}`, {
      method: "PUT",
      body: JSON.stringify({ password: person.password, email_confirm: true }),
    });
    return existing.id;
  }
  const created = await admin(config, "/auth/v1/admin/users", {
    method: "POST",
    body: JSON.stringify({ email: person.email, password: person.password, email_confirm: true }),
  });
  return created.id;
}

/** Run a block as Nina, so the seed goes through the policies, not around them. */
function asNina(ninaId, body) {
  return sql(`
    begin;
    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${ninaId}', true);
    ${body}
    commit;
  `);
}

export async function seed({ quiet = false } = {}) {
  const config = localConfig();
  assertLocal(config.url);

  const ids = {};
  for (const [key, person] of Object.entries(PEOPLE)) {
    ids[key] = await upsertUser(config, person);
  }

  sql(`
    delete from public.report_values;
    delete from public.report_notes;
    delete from public.report_top_items;
    delete from public.report_top_posts;
    delete from public.report_periods;
    -- Before the entities, and that is not alphabetical tidiness: both
    -- report_values and report_targets point at report_entities with
    -- on delete restrict (7 Oct), so an entity with a target against
    -- it refuses to go. Targets only ever hung off the month until
    -- 11 November, which is why this line was not needed before.
    delete from public.report_targets;
    delete from public.report_benchmarks;
    -- The Financials grids, for the same reason: a sales row linked to an
    -- offer holds that offer with on delete restrict, and the two grids
    -- hold the row.
    delete from public.report_actuals;
    delete from public.report_forecasts;
    delete from public.report_client_hours;
    delete from public.report_expenses;
    delete from public.report_sales_rows;
    delete from public.report_expense_categories;
    delete from public.report_staff;
    delete from public.report_entities;
    delete from public.report_access;
    delete from public.report_workspaces;
    delete from public.members where email like '%@aos.test';
    insert into public.members (id, email, full_name, role, status) values
      ('${ids.nina}', '${PEOPLE.nina.email}', '${PEOPLE.nina.name}', 'admin', 'active'),
      ('${ids.member}', '${PEOPLE.member.email}', '${PEOPLE.member.name}', 'member', 'active');
  `);

  asNina(ids.nina, `
    select public.create_report_workspace(
      '${ids.client}', 'retainer', '${RETAINER}', '${PEOPLE.client.name}', '${MONTHS.jul}');
    select public.create_report_workspace(
      '${ids.member}', 'aos_member', '${SELF_SERVE}', '${PEOPLE.member.name}', '${MONTHS.jul}');
  `);

  const retainerId = one(
    `select id from public.report_workspaces where business_name = '${RETAINER}';`,
  );
  const selfServeId = one(
    `select id from public.report_workspaces where business_name = '${SELF_SERVE}';`,
  );

  asNina(ids.nina, `
    select public.assign_report_team_member(
      '${retainerId}', '${ids.elize}', '${PEOPLE.elize.name}');
  `);

  // Figures for three months, as the service role, which is how the cron
  // and the importer write. Deliberately NOT an opening figure: the first
  // browser test is the screen asking for one.
  const v = (month, key, value) =>
    `insert into public.report_values (workspace_id, month, metric_key, value, entered_by)
     values ('${retainerId}', '${month}', '${key}', ${value}, '${ids.nina}');`;

  sql(`
    ${v(MONTHS.jul, "client_experience_clients_who_left", 1)}
    ${v(MONTHS.jul, "leads_conversions_new_clients", 3)}
    ${v(MONTHS.aug, "client_experience_clients_who_left", 2)}
    ${v(MONTHS.aug, "leads_conversions_new_clients", 5)}
    ${v(MONTHS.aug, "leads_conversions_new_leads_from_social", 12)}
    ${v(MONTHS.aug, "leads_conversions_new_leads_from_email", 6)}
    ${v(MONTHS.sep, "client_experience_clients_who_left", 0)}
    ${v(MONTHS.sep, "leads_conversions_new_clients", 4)}
    ${v(MONTHS.sep, "client_experience_renewals_and_upsells", 2)}
    ${v(MONTHS.sep, "client_experience_issues_raised", 1)}
    ${v(MONTHS.sep, "leads_conversions_new_leads_from_social", 20)}
    ${v(MONTHS.sep, "leads_conversions_new_leads_from_email", 8)}
    -- The funnel's three middle steps (§5.6, 16 November). **Calls
    -- converted is 3 and new clients is 4 on purpose**: one of
    -- September's clients bought without ever being on a call, which is
    -- the difference the funnel's last step must not swallow.
    ${v(MONTHS.aug, "leads_conversions_calls_booked", 18)}
    ${v(MONTHS.aug, "leads_conversions_calls_held", 14)}
    ${v(MONTHS.aug, "leads_conversions_calls_converted", 5)}
    ${v(MONTHS.sep, "leads_conversions_calls_booked", 24)}
    ${v(MONTHS.sep, "leads_conversions_calls_held", 18)}
    ${v(MONTHS.sep, "leads_conversions_calls_converted", 3)}
    -- **No cost figures here.** The four cost totals are the expense
    -- grid's buckets since 13 November, so report_values refuses one:
    -- they are pulled, like revenue. A test that wants costs puts them
    -- on the grid, which is where a person puts them.

    -- July and August published, September still a draft: the state the
    -- "client sees dashes while an earlier month is a draft" test needs.
    insert into public.report_periods (workspace_id, month, published_at, published_by)
    values ('${retainerId}', '${MONTHS.jul}', now(), '${ids.nina}'),
           ('${retainerId}', '${MONTHS.aug}', now(), '${ids.nina}');
    insert into public.report_periods (workspace_id, month)
    values ('${retainerId}', '${MONTHS.sep}');
  `);

  // Ads (§5.7): the §10.2 sample's shape — lead campaigns, a sales one,
  // a profile-visit one, and one nobody has classified, which is the
  // case the whole cost-per-lead rule turns on.
  const campaign = (name, goal) =>
    `insert into public.report_entities (workspace_id, entity_type, name, campaign_goal)
     values ('${retainerId}', 'ad_campaign', '${name}', ${goal ? `'${goal}'` : "null"});`;

  sql(`
    ${campaign("Lead form", "leads")}
    ${campaign("Workshop opt-in", "leads")}
    ${campaign("Retargeting sales", "sales")}
    ${campaign("Profile visits", "profile_visits")}
    ${campaign("Unclassified", null)}
  `);

  const spendFor = {
    "Lead form": { spend: 250, leads: 60, clicks: 2000, impressions: 30000 },
    "Workshop opt-in": { spend: 150, leads: 40, clicks: 1500, impressions: 20000 },
    "Retargeting sales": { spend: 50, leads: 0, clicks: 400, impressions: 5000 },
    "Profile visits": { spend: 100, leads: 0, clicks: 0, impressions: 3000 },
    Unclassified: { spend: 50, leads: 0, clicks: 300, impressions: 2000 },
  };

  for (const [name, f] of Object.entries(spendFor)) {
    sql(`
      insert into public.report_values (workspace_id, month, metric_key, entity_id, value, entered_by)
      select '${retainerId}', '${MONTHS.sep}', k.key, e.id, k.value, '${ids.nina}'
        from public.report_entities e,
             (values ('ads_spend', ${f.spend}), ('ads_leads', ${f.leads}),
                     ('ads_link_clicks', ${f.clicks}), ('ads_impressions', ${f.impressions}))
               as k(key, value)
       where e.workspace_id = '${retainerId}' and e.name = '${name}';
    `);
  }

  // Funnels (§5.5): an offer with a price, a funnel selling it, and one
  // funnel selling nothing — the dash case. July's figures are saved
  // before the price rises, so a browser test can watch the month keep
  // its own price.
  sql(`
    insert into public.report_entities (workspace_id, entity_type, name, price, pricing_model, hourly_cost)
    values ('${retainerId}', 'offer', 'Signature programme', 500, 'one_off', 40);
    insert into public.report_entities (workspace_id, entity_type, name, linked_offer_id)
    select '${retainerId}', 'funnel', 'Webinar funnel', id
      from public.report_entities
     where workspace_id = '${retainerId}' and entity_type = 'offer' and name = 'Signature programme';
    insert into public.report_entities (workspace_id, entity_type, name)
    values ('${retainerId}', 'funnel', 'Unlinked funnel');
  `);

  /**
   * The steps each funnel is made of (30 November).
   *
   * Webinar funnel is the shape the rebuild was asked for: a page, an
   * opt-in, a sale, and an order bump hanging off the sale. The
   * unlinked one is two steps, so there is a funnel in the fixture
   * whose Sale is not its first step and which has no bump to measure.
   */
  const step = (funnel, order, type, name, price = "null") =>
    `insert into public.report_entities
       (workspace_id, entity_type, name, parent_entity_id, step_type, sort_order, price)
     select '${retainerId}', 'funnel_step', '${name}', f.id, '${type}', ${order}, ${price}
       from public.report_entities f
      where f.workspace_id = '${retainerId}' and f.entity_type = 'funnel' and f.name = '${funnel}';`;

  sql(`
    ${step("Webinar funnel", 1, "page_views", "Webinar page")}
    ${step("Webinar funnel", 2, "opt_ins", "Registered")}
    ${step("Webinar funnel", 3, "sale", "Signature programme", 800)}
    ${step("Webinar funnel", 4, "order_bump", "Bump: workbook", 27)}
    ${step("Unlinked funnel", 1, "page_views", "Landing page")}
    ${step("Unlinked funnel", 2, "sale", "Mini session", 90)}
  `);

  /** A figure against any named entity of this client's. */
  const entityValue = (month, key, value, entity) =>
    `insert into public.report_values (workspace_id, month, metric_key, entity_id, value, entered_by)
     select '${retainerId}', '${month}', '${key}', e.id, ${value}, '${ids.nina}'
       from public.report_entities e
      where e.workspace_id = '${retainerId}' and e.name = '${entity}'
        and e.entity_type <> 'funnel_step';`;

  const stepValue = (month, key, value, funnel, stepName) =>
    `insert into public.report_values (workspace_id, month, metric_key, entity_id, value, entered_by)
     select '${retainerId}', '${month}', '${key}', s.id, ${value}, '${ids.nina}'
       from public.report_entities s
       join public.report_entities f on f.id = s.parent_entity_id
      where s.workspace_id = '${retainerId}' and s.entity_type = 'funnel_step'
        and f.name = '${funnel}' and s.name = '${stepName}';`;

  const count = (month, value, funnel, stepName) =>
    stepValue(month, "funnels_step_count", value, funnel, stepName);
  const priced = (month, value, funnel, stepName) =>
    stepValue(month, "funnels_step_price_at_month", value, funnel, stepName);

  // July: saved at £500, then published. Its price must never move —
  // which is the whole reason the captured price is a figure of its own
  // and not read off the step.
  sql(`
    ${count(MONTHS.jul, 1000, "Webinar funnel", "Webinar page")}
    ${count(MONTHS.jul, 200, "Webinar funnel", "Registered")}
    ${count(MONTHS.jul, 10, "Webinar funnel", "Signature programme")}
    ${priced(MONTHS.jul, 500, "Webinar funnel", "Signature programme")}
  `);

  // September is a draft, captured at £500, and the step now sells for
  // £800 — which is the state the correction button exists for.
  sql(`
    ${count(MONTHS.sep, 2000, "Webinar funnel", "Webinar page")}
    ${count(MONTHS.sep, 500, "Webinar funnel", "Registered")}
    ${count(MONTHS.sep, 8, "Webinar funnel", "Signature programme")}
    ${priced(MONTHS.sep, 500, "Webinar funnel", "Signature programme")}
    ${count(MONTHS.sep, 3, "Webinar funnel", "Bump: workbook")}
    ${priced(MONTHS.sep, 27, "Webinar funnel", "Bump: workbook")}
    ${count(MONTHS.sep, 400, "Unlinked funnel", "Landing page")}
    ${count(MONTHS.sep, 3, "Unlinked funnel", "Mini session")}
    update public.report_entities set price = 800
     where workspace_id = '${retainerId}' and name = 'Signature programme';
  `);

  // What September's calls bought (§5.6). Two of the three sales were
  // this offer; the third was work priced per job, which is what the
  // bespoke line is for — so the breakdown adds up to the funnel's last
  // step, which is the thing worth being able to check.
  sql(`
    ${entityValue(MONTHS.sep, "leads_conversions_sales_from_calls", 2, "Signature programme")}
    ${v(MONTHS.sep, "leads_conversions_bespoke_sales_from_calls", 1)}
    ${v(MONTHS.sep, "leads_conversions_value_of_bespoke_sales_from_calls", 1750)}
  `);

  // Trial Reels (§5.3): figures for September, and two months of hooks
  // so one of them is Proven and one is not.
  sql(`
    ${v(MONTHS.sep, "trial_reels_trial_reels_posted", 8)}
    ${v(MONTHS.sep, "trial_reels_total_views", 120000)}
    ${v(MONTHS.sep, "trial_reels_new_followers_from_trial_reels", 240)}
    ${v(MONTHS.sep, "trial_reels_profile_visits", 1200)}
    ${v(MONTHS.sep, "trial_reels_hours_spent_on_trial_reels", 16)}

    insert into public.report_top_items (workspace_id, month, item_type, rank, body, views) values
      ('${retainerId}', '${MONTHS.aug}', 'hook', 1, 'The one thing nobody tells you', 40000),
      ('${retainerId}', '${MONTHS.aug}', 'hook', 2, 'A one-off that did well', 18000),
      ('${retainerId}', '${MONTHS.sep}', 'hook', 1, 'The one thing nobody tells you', 51000),
      ('${retainerId}', '${MONTHS.sep}', 'hook', 2, 'Brand new this month', 12000),
      ('${retainerId}', '${MONTHS.sep}', 'b_roll', 1, 'Walking into the studio', 30000);
  `);

  // --- Stage 4: one launch, finished, with a second still planning ------
  //
  // Two so the list has something to compare and the cards show two
  // statuses; one of them carries real figures so the report page is not
  // a grid of dashes. Numbers from §6.6's worked example, so the planner
  // and the conversion rate agree with the brief rather than with
  // whatever looked plausible: 1,277 sign-ups, 600 live on day one, 30
  // sales at £500.
  sql(`
    insert into public.report_launches
      (workspace_id, name, description, status, goal_good, goal_better, goal_best,
       sign_up_goal_good, sign_up_goal_better, sign_up_goal_best, lead_tracker_url,
       planner_show_up_rate, planner_conversion_rate)
    values
      ('${retainerId}', 'Autumn challenge', 'Five days, then the masterclass',
       'completed', 30, 45, 60,
       -- Sign-ups beat Good and fall short of Better, so one of the two
       -- goal panels shows "Goal hit!" and the other shows what is left
       -- to go. A seed where every goal is met tests half the component.
       1000, 1500, 2000, 'https://docs.google.com/spreadsheets/d/1NorthwindAutumnLeads/edit',
       47, 5),
      ('${retainerId}', 'Spring relaunch', null, 'planning', 40, 60, 80,
       null, null, null, null, 47, 5);
  `);

  const launchId = one(
    `select id from public.report_launches
      where workspace_id = '${retainerId}' and name = 'Autumn challenge';`,
  );

  sql(`
    insert into public.report_launch_stages
      (launch_id, position, stage_type, name, live_days, sign_up_goal, attendance_goal,
       promo_start, promo_end, live_start, live_end, is_main_selling_stage)
    values
      ('${launchId}', 1, 'challenge', 'Five day challenge', 5, 1277, 600,
       '2026-09-01', '2026-09-13', '2026-09-14', '2026-09-18', false),
      ('${launchId}', 2, 'masterclass', 'The masterclass', 1, null, 600,
       '2026-09-14', '2026-09-18', '2026-09-19', '2026-09-19', true);

    insert into public.report_launch_prices
      (launch_id, name, plan, price, instalments, instalment_amount, is_main)
    values
      ('${launchId}', 'Pay in full early bird', 'full', 500, null, null, true),
      -- Monthly rather than an instalment plan, so MRR is a figure the
      -- tests can read: 8 sales x £200 a month. The contract value is
      -- still £600, which is what total revenue counts.
      ('${launchId}', 'Monthly, 3 months', 'monthly', 600, 3, 200, false);
  `);

  const stageOne = one(
    `select id from public.report_launch_stages
      where launch_id = '${launchId}' and position = 1;`,
  );
  const stageTwo = one(
    `select id from public.report_launch_stages
      where launch_id = '${launchId}' and position = 2;`,
  );
  const fullPrice = one(
    `select id from public.report_launch_prices
      where launch_id = '${launchId}' and is_main;`,
  );
  const planPrice = one(
    `select id from public.report_launch_prices
      where launch_id = '${launchId}' and not is_main;`,
  );

  /**
   * The three lists Nina's spec of 19 November added, seeded so the
   * browser suite walks them: the client's own sources, a row per email,
   * and the sign-ups counted day by day.
   *
   * Figures that reconcile, deliberately. The sources add up to the 30
   * sales and the 1,277 sign-ups of §6.6's worked example, so the
   * report's own "the sources account for n of m" warning stays quiet
   * unless something is actually wrong — a seed that trips a warning
   * teaches a test to expect one.
   */
  sql(`
    insert into public.report_launch_sources (launch_id, name, position, sign_up_target)
    values
      ('${launchId}', 'Email list', 1, 600),
      ('${launchId}', 'Meta ads', 2, 500),
      ('${launchId}', 'Instagram', 3, 200),
      ('${launchId}', 'Not sure', 4, null);

    insert into public.report_launch_emails
      (launch_id, stage_id, number, sent_on, subject, is_resend)
    values
      ('${launchId}', '${stageOne}', 1, '2026-09-01', 'The challenge starts Monday', false),
      ('${launchId}', '${stageOne}', 2, '2026-09-04', 'What we cover on day one', false),
      ('${launchId}', '${stageOne}', 3, '2026-09-04', 'What we cover on day one', true),
      ('${launchId}', '${stageTwo}', 1, '2026-09-19', 'Enrolment is open', false);
  `);

  const source = (name) =>
    one(`select id from public.report_launch_sources
          where launch_id = '${launchId}' and name = '${name}';`);
  const emailList = source("Email list");
  const metaAds = source("Meta ads");
  const instagram = source("Instagram");
  const notSure = source("Not sure");

  // `at.email` is still the number a person would say — "the second
  // email of the challenge" — and the figure is stored against that
  // email's row, looked up here. Which is the whole point of the 19
  // November review: renumber that email and its figures follow it.
  const lv = (metric, value, at = {}) =>
    `insert into public.report_launch_values
       (launch_id, metric_key, stage_id, price_id, source_id, day_number, email_id, value)
     values ('${launchId}', '${metric}',
             ${at.stage ? `'${at.stage}'` : "null"},
             ${at.price ? `'${at.price}'` : "null"},
             ${at.source ? `'${at.source}'` : "null"},
             ${at.day ?? "null"},
             ${
               at.email
                 ? `(select id from public.report_launch_emails
                      where stage_id = '${at.stage}' and number = ${at.email})`
                 : "null"
             }, ${value});`;

  sql(`
    ${lv("launches_sign_ups", 1277, { stage: stageOne })}
    ${lv("launches_live_attendees", 600, { stage: stageOne, day: 1 })}
    ${lv("launches_live_attendees", 540, { stage: stageOne, day: 2 })}
    ${lv("launches_live_attendees", 470, { stage: stageOne, day: 3 })}
    ${lv("launches_live_attendees", 430, { stage: stageOne, day: 4 })}
    ${lv("launches_live_attendees", 410, { stage: stageOne, day: 5 })}
    ${lv("launches_sign_ups", 900, { stage: stageTwo })}
    ${lv("launches_live_attendees", 600, { stage: stageTwo, day: 1 })}
    ${lv("launches_live_at_start", 600, { stage: stageTwo })}
    ${lv("launches_live_at_pitch", 520, { stage: stageTwo })}
    ${lv("launches_live_at_end_of_pitch", 430, { stage: stageTwo })}

    ${lv("launches_email_open_rate", 42, { stage: stageOne, email: 1 })}
    ${lv("launches_email_open_rate", 38, { stage: stageOne, email: 2 })}
    ${lv("launches_email_open_rate", 35, { stage: stageOne, email: 3 })}
    ${lv("launches_email_click_rate", 4.2, { stage: stageOne, email: 1 })}
    ${lv("launches_email_click_rate", 3.6, { stage: stageOne, email: 2 })}
    ${lv("launches_email_open_rate", 51, { stage: stageTwo, email: 1 })}
    ${lv("launches_email_click_rate", 6.1, { stage: stageTwo, email: 1 })}

    ${lv("launches_sales_per_price_option", 22, { price: fullPrice })}
    ${lv("launches_sales_per_price_option", 8, { price: planPrice })}
    ${lv("launches_sales_from_stage", 18)}
    ${lv("launches_sales_from_email", 7)}
    ${lv("launches_sales_from_dm", 3)}
    ${lv("launches_sales_from_referral", 2)}
    ${lv("launches_cash_collected_to_date", 12600)}

    ${lv("launches_sign_ups_from_source", 640, { source: emailList })}
    ${lv("launches_sales_from_source", 14, { source: emailList })}
    ${lv("launches_sign_ups_from_source", 420, { source: metaAds })}
    ${lv("launches_sales_from_source", 8, { source: metaAds })}
    ${lv("launches_sign_ups_from_source", 180, { source: instagram })}
    ${lv("launches_sales_from_source", 6, { source: instagram })}
    ${lv("launches_sign_ups_from_source", 37, { source: notSure })}
    ${lv("launches_sales_from_source", 2, { source: notSure })}

    ${lv("launches_email_list_size_sent_to", 8900, { stage: stageOne, email: 1 })}
    ${lv("launches_email_unique_clicks", 412, { stage: stageOne, email: 1 })}
    ${lv("launches_email_clicked_no_sign_up", 288, { stage: stageOne, email: 1 })}
    -- Email 3 is the resend, and it already has an open rate above.
    -- A click rate it did not have, so the resend row is complete.
    ${lv("launches_email_click_rate", 1.9, { stage: stageOne, email: 3 })}

    -- Her item 8, and the four figures have to be consistent with each
    -- other: £5,000 budget less £2,400 spent is £2,600 left, £2,400 over
    -- 3,100 clicks is £0.77 a click, and 420 sign-ups from ads is the
    -- same number the Meta ads SOURCE claims above. A seed whose ad
    -- sign-ups disagreed with its ad source would make two panels on one
    -- page contradict each other.
    ${lv("launches_ad_budget", 5000)}
    ${lv("launches_target_cost_per_sign_up", 9)}
    ${lv("launches_ad_spend", 2400)}
    ${lv("launches_ad_clicks", 3100)}
    ${lv("launches_ad_leads", 420)}
    ${lv("launches_ad_sales", 8)}

    ${lv("launches_sign_ups", 120, { day: 1 })}
    ${lv("launches_sign_ups", 260, { day: 2 })}
    ${lv("launches_sign_ups", 310, { day: 3 })}
    ${lv("launches_sign_ups", 180, { day: 4 })}
    ${lv("launches_sign_ups", 407, { day: 5 })}
  `);

  const out = { config, ids, retainerId, selfServeId, launchId };
  if (!quiet) {
    console.log(`seeded ${config.url}`);
    console.log(`  ${RETAINER} ${retainerId}`);
    console.log(`  ${SELF_SERVE} ${selfServeId}`);
    for (const [key, p] of Object.entries(PEOPLE)) console.log(`  ${key.padEnd(7)} ${p.email}`);
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seed().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
