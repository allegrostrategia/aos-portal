/**
 * "Preview as client" (Nina, 30 November 2026).
 *
 * She needs to read a client's report exactly as the client reads it
 * before inviting them. The design is one decision in one place —
 * `resolveReportContext` answers `canEdit`, `canPublish`,
 * `showDraftState` and the month list as the client would get them — so
 * this file tests that place rather than the thirty screens that ask it.
 *
 * Three things it has to hold, and the third is the one that would be
 * silent:
 *
 *   · an admin previewing loses every editor's answer, including the
 *     unpublished months;
 *   · nobody else can preview at all, because `?preview=1` is a URL
 *     parameter and anybody can type one;
 *   · **a preview cannot write.** The reply box is the only client
 *     control a preview draws, and before this existed nothing but a
 *     client could ever reach `addClientReply`. The component disables
 *     the form; this is the half that holds when it doesn't.
 */
import test from "node:test";
import assert from "node:assert/strict";

import "./hooks.mjs";
import { createTestDatabase, asMember } from "./pglite.mjs";
import { configure } from "./stubs/supabase-server.mjs";

process.env.NEXT_PUBLIC_SITE_URL = "https://aos.allegrostrategia.com";

const { resolveReportContext, reportHref } = await import("../../src/lib/reporting/context.ts");
const { addClientReply } = await import("../../src/lib/reporting/reply-actions.ts");

const NINA = "11111111-1111-1111-1111-111111111111";
const ELIZE = "22222222-2222-2222-2222-222222222222";
const CLIENT = "33333333-3333-3333-3333-333333333333";
const MEMBER = "44444444-4444-4444-4444-444444444444";
const ATTENDEE = "55555555-5555-5555-5555-555555555555";

const JUL = "2026-07-01";
const AUG = "2026-08-01";
const SEP = "2026-09-01";
/** Mid-October, so August and September are both finished months. */
const TODAY = "2026-10-15";

const db = await createTestDatabase();

await db.exec(`
  insert into auth.users (id, email) values
    ('${NINA}','nina@allegro.test'),
    ('${ELIZE}','elize@allegro.test'),
    ('${CLIENT}','bella@client.test'),
    ('${MEMBER}','ruth@member.test'),
    ('${ATTENDEE}','cora@chiarezza.test');
  insert into public.members (id, email, full_name, role, status) values
    ('${NINA}','nina@allegro.test','Nina Oliver','admin','active'),
    ('${MEMBER}','ruth@member.test','Ruth Member','member','active');
`);

let WS;
let MEMBER_WS;
let CHIAREZZA_WS;
/** A client Nina has set up and not invited yet — her stated reason for this. */
let UNINVITED_WS;

await asMember(db, NINA, async () => {
  WS = (
    await db.query(`select (public.create_report_workspace(
      '${CLIENT}', 'retainer', 'Northwind Studio', 'Bella Hart', '${JUL}')).id as id`)
  ).rows[0].id;
  MEMBER_WS = (
    await db.query(`select (public.create_report_workspace(
      '${MEMBER}', 'aos_member', 'Ruth Coaching', 'Ruth', '${JUL}')).id as id`)
  ).rows[0].id;
  CHIAREZZA_WS = (
    await db.query(`select (public.create_report_workspace(
      '${ATTENDEE}', 'chiarezza', 'Cora Ceramics', 'Cora Vane', '${JUL}')).id as id`)
  ).rows[0].id;
  await db.query(`select public.assign_report_team_member('${WS}', '${ELIZE}', 'Elize')`);

  // August published, September still a draft. Both are finished months
  // on 15 October, so the only thing keeping September off the client's
  // report is that it has not been sent.
  await db.query(`insert into public.report_periods
                    (workspace_id, month, published_at, published_by)
                  values ('${WS}', '${AUG}', now(), '${NINA}'),
                         ('${WS}', '${SEP}', null, null)`);

  // A client set up for a business whose contact has no login yet. This
  // is the state her ask names — "before inviting them" — and it is the
  // one where there is no grant to read a name off.
  UNINVITED_WS = (
    await db.query(`insert into public.report_workspaces
                      (kind, business_name, currency, first_month,
                       pending_client_name, pending_client_email)
                    values ('retainer', 'Harlow & Co', 'GBP', '${JUL}',
                            'Jo Harlow', 'jo@harlow.test')
                    returning id`)
  ).rows[0].id;
});

const as = (uid) => configure(db, uid);

const open = (uid, params) => {
  as(uid);
  return resolveReportContext(params, TODAY);
};

const preview = (uid, extra = {}) =>
  open(uid, { workspace: WS, preview: "1", ...extra });

// ---------------------------------------------------------------------------
// What an admin's preview is
// ---------------------------------------------------------------------------

test("Nina previewing loses every answer an editor gets", async () => {
  const ctx = await preview(NINA);

  assert.equal(ctx.canEdit, false, "no entry links, no save, no targets screen");
  assert.equal(ctx.canPublish, false, "no publish, no taking it back");
  assert.equal(ctx.showDraftState, false, "no DRAFT badge");
  assert.ok(ctx.previewAs, "and the banner has something to draw");
});

test("and keeps them when she is not", async () => {
  const ctx = await open(NINA, { workspace: WS });

  assert.equal(ctx.canEdit, true);
  assert.equal(ctx.canPublish, true);
  assert.equal(ctx.showDraftState, true);
  assert.equal(ctx.previewAs, null, "nothing is drawn in an ordinary request");
});

test("the banner names the person who reads the report", async () => {
  const ctx = await preview(NINA);
  assert.equal(ctx.previewAs.name, "Bella Hart");
  assert.equal(ctx.previewAs.note, null, "a retainer's preview is the whole truth");
});

test("and the person about to, on a client with no login yet", async () => {
  // The case her ask names. There is no grant, so there is no display
  // name — only the contact the invitation will go to.
  const ctx = await open(NINA, { workspace: UNINVITED_WS, preview: "1" });
  assert.equal(ctx.previewAs.name, "Jo Harlow");
});

test("a draft month is gone from the picker", async () => {
  // September exists, is finished, and has figures in it. The client has
  // not been sent it, so it is not one of their months.
  const ctx = await preview(NINA);
  const offered = ctx.month.options.map((o) => o.month);

  assert.ok(offered.includes(AUG), "the month they were sent is there");
  assert.equal(ctx.month.month, AUG, "and is where she lands");
  assert.ok(!offered.includes(JUL), "a month never published is not offered");
});

test("and reached by URL it is a holding screen, not a report", async () => {
  // `resolveMonth` keeps an in-range month on screen so the page can say
  // it is being prepared — the same answer the client gets. The pages
  // read `monthPublished` and draw `MonthBeingPrepared` before they
  // fetch a figure.
  const ctx = await preview(NINA, { month: "2026-09" });

  assert.equal(ctx.month.month, SEP, "the URL is honoured");
  assert.equal(ctx.monthPublished, false, "and the figures are not");
});

test("without preview, she reads the draft as she must", async () => {
  const ctx = await open(NINA, { workspace: WS, month: "2026-09" });
  assert.equal(ctx.monthPublished, true, "September is hers to work on");
});

// ---------------------------------------------------------------------------
// Who cannot
// ---------------------------------------------------------------------------

test("Elize asking for a preview is simply not previewing", async () => {
  const ctx = await open(ELIZE, { workspace: WS, preview: "1" });

  assert.equal(ctx.previewAs, null);
  assert.equal(ctx.canEdit, true, "and she can still enter the figures");
});

test("the client's own URL with ?preview=1 is their own report", async () => {
  const ctx = await open(CLIENT, { workspace: WS, preview: "1" });

  assert.equal(ctx.previewAs, null, "no banner — they are not previewing anybody");
  assert.equal(ctx.canEdit, false, "which is what they were anyway");
});

test("a Chiarezza attendee cannot preview away their own entry screens", async () => {
  // The one case where honouring it for a non-admin would take something
  // away: a self-serve client edits their own figures.
  const ctx = await open(ATTENDEE, { workspace: CHIAREZZA_WS, preview: "1" });

  assert.equal(ctx.previewAs, null);
  assert.equal(ctx.canEdit, true, "still theirs to fill in");
});

test("Nina previewing a Chiarezza client is told what it cannot show", async () => {
  const ctx = await open(NINA, { workspace: CHIAREZZA_WS, preview: "1" });

  assert.ok(ctx.previewAs, "she can preview one");
  assert.equal(ctx.canEdit, false, "read-only, like every preview");
  assert.match(
    ctx.previewAs.note ?? "",
    /entry screens/,
    "and the banner admits the entry controls are missing",
  );
});

test("a member's workspace is not previewable at all", async () => {
  const ctx = await open(NINA, { workspace: MEMBER_WS, preview: "1" });

  assert.equal(ctx.previewAs, null, "there is no second person in it");
  assert.equal(ctx.canEdit, true, "so nothing was taken away either");
});

// ---------------------------------------------------------------------------
// It cannot write
// ---------------------------------------------------------------------------

test("a reply cannot be sent from a preview", async () => {
  // The reply box is the only client control a preview draws, because
  // "notes as the client sees them, reply only" is what she asked to
  // see. The component disables it. If that ever stops being true, the
  // row this would write is a line in a conversation that nobody said:
  // authored by Nina, typed as the client's.
  as(NINA);
  const form = new FormData();
  form.set("workspace_id", WS);
  form.set("month", AUG);
  form.set("body", "Looks good to me — Nina, by accident.");

  const result = await addClientReply(null, form);

  assert.match(result?.error ?? "", /isn't theirs/, result?.notice ?? "no error");

  const { rows } = await asMember(db, NINA, () =>
    db.query(`select count(*)::int as n from public.report_notes
               where workspace_id = '${WS}' and note_type = 'client_reply'`),
  );
  assert.equal(rows[0].n, 0, "and nothing was written");
});

test("nor by the team member who enters their figures", async () => {
  as(ELIZE);
  const form = new FormData();
  form.set("workspace_id", WS);
  form.set("month", AUG);
  form.set("body", "On their behalf.");

  assert.match((await addClientReply(null, form))?.error ?? "", /isn't theirs/);
});

test("but the client still replies to their own published month", async () => {
  // The guard above must not have closed the door it was standing beside.
  as(CLIENT);
  const form = new FormData();
  form.set("workspace_id", WS);
  form.set("month", AUG);
  form.set("body", "One question about the ads line.");

  const result = await addClientReply(null, form);
  assert.equal(result?.error, undefined, result?.error);

  const { rows } = await asMember(db, NINA, () =>
    db.query(`select author_name, body from public.report_notes
               where workspace_id = '${WS}' and note_type = 'client_reply'`),
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].author_name, "Bella Hart", "signed with their name, not Nina's");
});

// ---------------------------------------------------------------------------
// It survives a click
// ---------------------------------------------------------------------------

test("the business picker is gone, and the business is not", async () => {
  // §13's rule — a client never sees a client switcher — applied to the
  // one reader who has something to switch to. The two halves come
  // apart here and nowhere else: hide the control, keep the id, or
  // every link lands her on whichever workspace is first, under a
  // banner naming this one.
  const ctx = await preview(NINA);

  assert.equal(ctx.showWorkspacePicker, false, "no switcher in a client's view");
  assert.match(reportHref("/reporting/offers", ctx), new RegExp(`workspace=${WS}`));
});

test("every link built in a preview is still a preview", async () => {
  // The failure this prevents is not a crash. It is `?preview=1`
  // surviving one hop and not the next — Nina clicking Financials and
  // silently becoming herself again, on a screen that now has entry
  // links on it, which reads as a bug in the page she landed on.
  const ctx = await preview(NINA);

  for (const path of ["/reporting", "/reporting/financials", "/reporting/print"]) {
    assert.match(reportHref(path, ctx), /[?&]preview=1(&|$)/, path);
  }
});

test("the way out carries the month and the business and drops the preview", async () => {
  const ctx = await preview(NINA, { month: "2026-08" });
  const out = reportHref("/reporting", ctx, { preview: false });

  assert.ok(!/preview/.test(out), out);
  assert.match(out, /month=2026-08/, "exiting a preview of August stays on August");
});

test("and an ordinary link has no preview in it", async () => {
  const ctx = await open(NINA, { workspace: WS });
  assert.ok(!/preview/.test(reportHref("/reporting", ctx)));
});
