/**
 * Funnels as a step builder (Dom, 30 November), driven through the real
 * actions against the real policies.
 *
 * The file this replaces tested the price a funnel month keeps. That
 * rule has not changed — it has moved one level down, onto each paid
 * step — so it is still most of what is here:
 *
 *   1. captured on the first save of that step's month;
 *   2. later saves leave it alone — **December must not rewrite June**;
 *   3. a published month never changes it, by any route;
 *   4. the correction is a button, on unpublished months only.
 *
 * Rule 5 is gone, deliberately: pointing a funnel at a different offer
 * used to move the price, because the offer's price WAS the funnel's.
 * A paid step carries its own now, which is the whole point of a funnel
 * that sells a £27 workbook, a £12 bump and a £150 audit.
 *
 * Plus the three things the list itself can get wrong: the order, which
 * every rate is a share of; who may change it; and what happens to a
 * step somebody takes out.
 */
import test from "node:test";
import assert from "node:assert/strict";

import "./hooks.mjs";
import { createTestDatabase, asMember } from "./pglite.mjs";
import { configure } from "./stubs/supabase-server.mjs";

const { saveFunnel } = await import("../../src/lib/reporting/funnel-actions.ts");
const {
  saveFunnelStep,
  removeFunnelStep,
  moveFunnelStep,
  saveFunnelStepMonth,
  useCurrentStepPrice,
} = await import("../../src/lib/reporting/funnel-step-actions.ts");
const { publishMonth } = await import("../../src/lib/reporting/note-actions.ts");
const { resolveReportContext } = await import("../../src/lib/reporting/context.ts");
const { getMonthFigures } = await import("../../src/lib/reporting/month-figures.ts");

const NINA = "11111111-1111-1111-1111-111111111111";
const CLIENT = "22222222-2222-2222-2222-222222222222";
const JUN = "2026-06-01";
const JUL = "2026-07-01";
const DEC = "2026-12-01";

const db = await createTestDatabase();

await db.exec(`
  insert into auth.users (id, email) values
    ('${NINA}','nina@allegro.test'), ('${CLIENT}','bella@client.test');
  insert into public.members (id, email, full_name, role, status)
    values ('${NINA}','nina@allegro.test','Nina Oliver','admin','active');
`);

const WS = (
  await asMember(db, NINA, () =>
    db.query(`select (public.create_report_workspace(
      '${CLIENT}', 'retainer', 'Northwind Studio', 'Bella Test', '${JUN}')).id as id`),
  )
).rows[0].id;

const as = (uid, fn) => {
  configure(db, uid);
  return fn();
};
const form = (fields) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, String(v));
  return f;
};
const rows = async (sql) => (await asMember(db, NINA, () => db.query(sql))).rows;

const funnelId = async (name) =>
  (
    await rows(`select id from public.report_entities
                 where workspace_id = '${WS}' and entity_type = 'funnel' and name = '${name}'`)
  )[0].id;

const stepId = async (funnel, name) =>
  (
    await rows(`select s.id from public.report_entities s
                  join public.report_entities p on p.id = s.parent_entity_id
                 where s.workspace_id = '${WS}' and s.entity_type = 'funnel_step'
                   and s.name = '${name}' and p.name = '${funnel}'`)
  )[0].id;

const stepOrder = async (funnel) =>
  (
    await rows(`select s.name from public.report_entities s
                  join public.report_entities p on p.id = s.parent_entity_id
                 where p.name = '${funnel}' and s.active
                 order by s.sort_order`)
  ).map((r) => r.name);

const capturedPrice = async (id, month) => {
  const found = await rows(`
    select value::float v from public.report_values
     where workspace_id = '${WS}' and month = '${month}'
       and metric_key = 'funnels_step_price_at_month' and entity_id = '${id}'`);
  return found[0]?.v ?? null;
};

const countOf = async (id, month) => {
  const found = await rows(`
    select value::float v from public.report_values
     where workspace_id = '${WS}' and month = '${month}'
       and metric_key = 'funnels_step_count' and entity_id = '${id}'`);
  return found[0]?.v ?? null;
};

/** The month as a reader of the report sees it. */
const funnelsOn = async (month) => {
  configure(db, NINA);
  const ctx = await resolveReportContext({ workspace: WS, month: month.slice(0, 7) }, "2027-01-15");
  const figures = await getMonthFigures(ctx);
  return figures.funnelRows;
};

// ---------------------------------------------------------------------------
// Building the list
// ---------------------------------------------------------------------------

let SOVEREIGN;
let PAGE;
let SALE;
let BUMP;

test("Nina builds a funnel out of steps", async () => {
  // Marcella's shape, which the model this replaces could not hold:
  // a page, a low-ticket offer, a bump on its checkout.
  await as(NINA, () => saveFunnel(null, form({ workspace_id: WS, name: "Sovereign Femme" })));
  SOVEREIGN = await funnelId("Sovereign Femme");

  for (const [name, step_type, price] of [
    ["Freebie page", "page_views", ""],
    ["£27 workbook", "sale", "27"],
    ["Bump: audio", "order_bump", "12"],
  ]) {
    const result = await as(NINA, () =>
      saveFunnelStep(
        null,
        form({ workspace_id: WS, funnel_id: SOVEREIGN, name, step_type, price }),
      ),
    );
    assert.equal(result?.error, undefined, result?.error);
  }

  assert.deepEqual(await stepOrder("Sovereign Femme"), [
    "Freebie page",
    "£27 workbook",
    "Bump: audio",
  ]);

  PAGE = await stepId("Sovereign Femme", "Freebie page");
  SALE = await stepId("Sovereign Femme", "£27 workbook");
  BUMP = await stepId("Sovereign Femme", "Bump: audio");
});

test("a step that is not paid for carries no price", async () => {
  // Not cosmetic: a price on an opt-in would produce revenue from a
  // step where nobody paid anything.
  const [row] = await rows(`select price from public.report_entities where id = '${PAGE}'`);
  assert.equal(row.price, null);
});

test("changing a step's kind to an unpaid one takes its price away", async () => {
  // Otherwise the step stops producing revenue while still carrying the
  // number that produced it — a state somebody would later find and
  // reasonably call a bug.
  await as(NINA, () =>
    saveFunnelStep(
      null,
      form({
        workspace_id: WS,
        funnel_id: SOVEREIGN,
        step_id: BUMP,
        name: "Bump: audio",
        step_type: "other",
        price: "12",
      }),
    ),
  );
  let [row] = await rows(`select price from public.report_entities where id = '${BUMP}'`);
  assert.equal(row.price, null);

  // Put it back for the rest of the file.
  await as(NINA, () =>
    saveFunnelStep(
      null,
      form({
        workspace_id: WS,
        funnel_id: SOVEREIGN,
        step_id: BUMP,
        name: "Bump: audio",
        step_type: "order_bump",
        price: "12",
      }),
    ),
  );
  [row] = await rows(`select price::float p from public.report_entities where id = '${BUMP}'`);
  assert.equal(row.p, 12);
});

test("two funnels may each have a step of the same name", async () => {
  // The old unique rule was one name per (client, type), which for
  // steps would mean one funnel in the whole client could have a
  // "Sales page".
  await as(NINA, () => saveFunnel(null, form({ workspace_id: WS, name: "Second funnel" })));
  const second = await funnelId("Second funnel");
  const result = await as(NINA, () =>
    saveFunnelStep(
      null,
      form({ workspace_id: WS, funnel_id: second, name: "Freebie page", step_type: "page_views" }),
    ),
  );
  assert.equal(result?.error, undefined, result?.error);
});

test("but not twice in the same funnel", async () => {
  const result = await as(NINA, () =>
    saveFunnelStep(
      null,
      form({
        workspace_id: WS,
        funnel_id: SOVEREIGN,
        name: "Freebie page",
        step_type: "page_views",
      }),
    ),
  );
  assert.match(result?.error ?? "", /already has a step called/);
});

test("a step cannot be put in another client's funnel", async () => {
  const result = await as(NINA, () =>
    saveFunnelStep(
      null,
      form({
        workspace_id: WS,
        funnel_id: "00000000-0000-0000-0000-000000000000",
        name: "Nope",
        step_type: "page_views",
      }),
    ),
  );
  assert.match(result?.error ?? "", /not one of this client's/);
});

// ---------------------------------------------------------------------------
// The order, which every rate is a share of
// ---------------------------------------------------------------------------

test("a step moves, and the one it passes moves with it", async () => {
  // **Swapped, not renumbered.** A renumber that half-applied would
  // leave two steps claiming the same place, and the page would then
  // order them by name — silently changing every rate below.
  await as(NINA, () =>
    moveFunnelStep(null, form({ workspace_id: WS, step_id: BUMP, direction: "up" })),
  );
  assert.deepEqual(await stepOrder("Sovereign Femme"), [
    "Freebie page",
    "Bump: audio",
    "£27 workbook",
  ]);

  await as(NINA, () =>
    moveFunnelStep(null, form({ workspace_id: WS, step_id: BUMP, direction: "down" })),
  );
  assert.deepEqual(await stepOrder("Sovereign Femme"), [
    "Freebie page",
    "£27 workbook",
    "Bump: audio",
  ]);
});

test("the first step cannot move up", async () => {
  const result = await as(NINA, () =>
    moveFunnelStep(null, form({ workspace_id: WS, step_id: PAGE, direction: "up" })),
  );
  assert.match(result?.error ?? "", /already first/);
  assert.deepEqual(await stepOrder("Sovereign Femme"), [
    "Freebie page",
    "£27 workbook",
    "Bump: audio",
  ]);
});

// ---------------------------------------------------------------------------
// The month, and the price it keeps
// ---------------------------------------------------------------------------

test("rule 1: the first save captures each paid step's price", async () => {
  const result = await as(NINA, () =>
    saveFunnelStepMonth(
      null,
      form({
        workspace_id: WS,
        month: JUN,
        [`c:${PAGE}`]: "4000",
        [`c:${SALE}`]: "100",
        [`c:${BUMP}`]: "40",
      }),
    ),
  );
  assert.equal(result?.error, undefined, result?.error);

  assert.equal(await capturedPrice(SALE, JUN), 27);
  assert.equal(await capturedPrice(BUMP, JUN), 12);
  assert.equal(await capturedPrice(PAGE, JUN), null, "an unpaid step captures nothing");
});

test("rule 2: December does not rewrite June", async () => {
  // The price goes up, and June is re-saved to fix a typo. June keeps
  // the price it was worked out at.
  await as(NINA, () =>
    saveFunnelStep(
      null,
      form({
        workspace_id: WS,
        funnel_id: SOVEREIGN,
        step_id: SALE,
        name: "£27 workbook",
        step_type: "sale",
        price: "47",
      }),
    ),
  );

  await as(NINA, () =>
    saveFunnelStepMonth(null, form({ workspace_id: WS, month: JUN, [`c:${SALE}`]: "101" })),
  );

  assert.equal(await capturedPrice(SALE, JUN), 27, "June's price is June's");
  assert.equal(await countOf(SALE, JUN), 101, "and the correction landed");
});

test("a later month captures the new price, which is the point", async () => {
  await as(NINA, () =>
    saveFunnelStepMonth(null, form({ workspace_id: WS, month: JUL, [`c:${SALE}`]: "80" })),
  );
  assert.equal(await capturedPrice(SALE, JUL), 47);
});

test("revenue uses each month's own price", async () => {
  const june = await funnelsOn(JUN);
  const sovereign = june.find((f) => f.name === "Sovereign Femme");
  // 101 × £27 + 40 × £12
  assert.equal(sovereign.result.revenue, 101 * 27 + 40 * 12);

  const july = (await funnelsOn(JUL)).find((f) => f.name === "Sovereign Femme");
  assert.equal(july.result.revenue, 80 * 47);
});

test("a bump's rate is a share of the sales, not of the step above it", async () => {
  // The assertion this whole rebuild turns on. Measured against the
  // step above, this would read 1% of 4000 page views — a believable
  // number about the wrong population.
  const june = (await funnelsOn(JUN)).find((f) => f.name === "Sovereign Femme");
  const bump = june.result.rows.find((row) => row.step.name === "Bump: audio");

  assert.equal(bump.rate, (40 / 101) * 100);
  assert.equal(bump.rateOf.name, "£27 workbook");
});

test("rule 4: the button takes the current price, on an unpublished month", async () => {
  const result = await as(NINA, () =>
    useCurrentStepPrice(null, form({ workspace_id: WS, month: JUN, step_id: SALE })),
  );
  assert.equal(result?.error, undefined, result?.error);
  assert.equal(await capturedPrice(SALE, JUN), 47);
});

test("rule 3: once June is published, nothing moves its price", async () => {
  await as(NINA, () => publishMonth(null, form({ workspace_id: WS, month: JUN })));

  await as(NINA, () =>
    saveFunnelStep(
      null,
      form({
        workspace_id: WS,
        funnel_id: SOVEREIGN,
        step_id: SALE,
        name: "£27 workbook",
        step_type: "sale",
        price: "97",
      }),
    ),
  );

  const result = await as(NINA, () =>
    useCurrentStepPrice(null, form({ workspace_id: WS, month: JUN, step_id: SALE })),
  );
  assert.match(result?.error ?? "", /published month keeps the price/);
  assert.equal(await capturedPrice(SALE, JUN), 47, "and it did not move");
});

test("and the figures are held by the screen, not by the database", async () => {
  /**
   * **Nina passes the published-month guard, on purpose**, and this
   * test exists so that is written down somewhere other than a comment.
   *
   * `guard_report_published_month` returns early for
   * `is_portal_admin()` — she is the only person who can unpublish, so
   * locking her out of her own published month would be a trap. The
   * lock is a route, not a permission (`locked.ts`): her entry screen
   * goes read-only with everybody else's, which `funnels.spec.ts`
   * checks in a browser, and the way through is unpublish → fix →
   * republish, which emails the client that it changed.
   *
   * What does NOT move is the price, and that is `decidePrice` rather
   * than any policy — so a write that gets through by any route still
   * cannot change what the month was worked out at.
   */
  const result = await as(NINA, () =>
    saveFunnelStepMonth(null, form({ workspace_id: WS, month: JUN, [`c:${SALE}`]: "999" })),
  );
  assert.equal(result?.error, undefined, result?.error);
  assert.equal(await capturedPrice(SALE, JUN), 47, "the price is still June's");

  // Put it back, so the months below are the ones the tests above left.
  await as(NINA, () =>
    saveFunnelStepMonth(null, form({ workspace_id: WS, month: JUN, [`c:${SALE}`]: "101" })),
  );
  assert.equal(await countOf(SALE, JUN), 101);
});

// ---------------------------------------------------------------------------
// Taking a step out
// ---------------------------------------------------------------------------

test("a step taken out keeps the months it already has", async () => {
  // Rule 7. December's funnel no longer has a bump in it; June's
  // report, which the client has read, still does.
  await as(NINA, () =>
    removeFunnelStep(null, form({ workspace_id: WS, step_id: BUMP })),
  );

  const june = (await funnelsOn(JUN)).find((f) => f.name === "Sovereign Femme");
  assert.ok(
    june.result.rows.some((row) => row.step.name === "Bump: audio"),
    "June still has it",
  );
  assert.equal(june.result.revenue, 101 * 47 + 40 * 12, "and still counts its money");

  const december = (await funnelsOn(DEC)).find((f) => f.name === "Sovereign Femme");
  assert.ok(
    !december.result.rows.some((row) => row.step.name === "Bump: audio"),
    "December does not",
  );
});

test("and it comes back whole", async () => {
  await as(NINA, () =>
    removeFunnelStep(null, form({ workspace_id: WS, step_id: BUMP, restore: "1" })),
  );
  const december = (await funnelsOn(DEC)).find((f) => f.name === "Sovereign Femme");
  assert.ok(december.result.rows.some((row) => row.step.name === "Bump: audio"));
});

// ---------------------------------------------------------------------------
// Who may
// ---------------------------------------------------------------------------

test("the client can do none of it", async () => {
  // A retainer client views and comments; Allegro enters their data.
  const refusals = await Promise.all([
    as(CLIENT, () =>
      saveFunnelStep(
        null,
        form({
          workspace_id: WS,
          funnel_id: SOVEREIGN,
          name: "Mine now",
          step_type: "sale",
          price: "1",
        }),
      ),
    ),
    as(CLIENT, () =>
      saveFunnelStepMonth(null, form({ workspace_id: WS, month: JUL, [`c:${SALE}`]: "1" })),
    ),
    as(CLIENT, () => moveFunnelStep(null, form({ workspace_id: WS, step_id: SALE, direction: "up" }))),
    as(CLIENT, () => removeFunnelStep(null, form({ workspace_id: WS, step_id: SALE }))),
    as(CLIENT, () => useCurrentStepPrice(null, form({ workspace_id: WS, month: JUL, step_id: SALE }))),
  ]);

  for (const result of refusals) {
    assert.match(result?.error ?? "", /filled in by your Allegro team/);
  }

  assert.equal(await countOf(SALE, JUL), 80, "and July is as Nina left it");
});
