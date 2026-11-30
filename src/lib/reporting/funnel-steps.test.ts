import assert from "node:assert/strict";
import { test } from "node:test";

import {
  byRevenue,
  calculateFunnelMonth,
  funnelMonthIsEmpty,
  stepIsPaid,
  STEP_KINDS,
  STEP_TYPES,
  type FunnelStep,
  type FunnelStepType,
  type StepMonth,
} from "./funnel-steps.ts";

/**
 * What a funnel's steps add up to (Dom, 30 November).
 *
 * The shape under test is the one he named: **freebie → low-ticket
 * offer → order bump → upsell → upsell**, Marcella's Sovereign Femme.
 * Every rule that could be wrong in a plausible way is in it — a take
 * rate measured against the step above instead of the Sale would
 * produce a believable percentage, and nobody would query it.
 */

let n = 0;
const step = (
  stepType: FunnelStepType,
  name: string,
  price: number | null = null,
): FunnelStep => ({ id: `s${(n += 1)}`, name, stepType, price, sortOrder: n });

/** Marcella's, with the counts she would type. */
function sovereign() {
  const page = step("page_views", "Freebie page");
  const optIn = step("opt_ins", "Freebie opt-in");
  const sale = step("sale", "£27 workbook", 27);
  const bump = step("order_bump", "Bump: audio", 12);
  const upsell = step("upsell", "Upsell: 1:1 audit", 150);

  const counts: Record<string, number | null> = {
    [page.id]: 4000,
    [optIn.id]: 1000,
    [sale.id]: 100,
    [bump.id]: 40,
    [upsell.id]: 10,
  };
  const prices: Record<string, number | null> = {
    [sale.id]: 27,
    [bump.id]: 12,
    [upsell.id]: 150,
  };

  const steps = [page, optIn, sale, bump, upsell];
  const monthOf = (id: string): StepMonth => ({
    count: counts[id] ?? null,
    priceAtMonth: prices[id] ?? null,
  });

  return { steps, monthOf, page, optIn, sale, bump, upsell, counts, prices };
}

// ---------------------------------------------------------------------------
// The rates
// ---------------------------------------------------------------------------

test("each step is measured against the step before it", () => {
  const f = sovereign();
  const { rows } = calculateFunnelMonth(f.steps, f.monthOf);

  assert.equal(rows[0].rate, null, "the first step has nothing to be a share of");
  assert.equal(rows[0].rateOf, null);
  // 1000 ÷ 4000 — which is also §5.5's "opt-in rate = opt-ins ÷ page views",
  // falling out of the general rule rather than being a special case.
  assert.equal(rows[1].rate, 25);
  assert.equal(rows[1].rateOf?.name, "Freebie page");
  // 100 ÷ 1000
  assert.equal(rows[2].rate, 10);
  assert.equal(rows[2].rateOf?.name, "Freebie opt-in");
});

test("but a bump and an upsell are measured against the Sale", () => {
  // **The one that would be plausible if it were wrong.** Measured
  // against the step above, the upsell would read 25% (10 of 40 bumps)
  // instead of 10% (10 of 100 sales) — a number that looks fine on a
  // report and is about the wrong population.
  const f = sovereign();
  const { rows } = calculateFunnelMonth(f.steps, f.monthOf);

  assert.equal(rows[3].rate, 40, "40 bumps out of 100 sales");
  assert.equal(rows[3].rateOf?.name, "£27 workbook");

  assert.equal(rows[4].rate, 10, "10 upsells out of 100 sales, not out of 40 bumps");
  assert.equal(rows[4].rateOf?.name, "£27 workbook");
});

test("two upsells are both out of the Sale, not out of each other", () => {
  // Dom's example ends "upsell → upsell". Chained, the second would be
  // a share of the first, which is how a funnel with two upsells
  // reports a 60% take rate on something 3% of buyers took.
  const page = step("page_views", "Page");
  const sale = step("sale", "Course", 500);
  const one = step("upsell", "Upsell: coaching", 900);
  const two = step("upsell", "Upsell: retreat", 2000);
  const counts: Record<string, number> = {
    [page.id]: 1000, [sale.id]: 50, [one.id]: 10, [two.id]: 6,
  };
  const { rows } = calculateFunnelMonth([page, sale, one, two], (id) => ({
    count: counts[id] ?? null,
    priceAtMonth: null,
  }));

  assert.equal(rows[2].rate, 20, "10 of 50");
  assert.equal(rows[3].rate, 12, "6 of 50 — not 60% of the ten who took the first");
});

test("a take rate falls back to the step above when there is no Sale yet", () => {
  // Somebody who has built the bump before the thing it attaches to.
  // A dash would be right and unhelpful; "of the step above" is at
  // least true, and the row says which step it is out of.
  const page = step("page_views", "Page");
  const bump = step("order_bump", "Bump", 10);
  const counts: Record<string, number> = { [page.id]: 200, [bump.id]: 20 };
  const { rows } = calculateFunnelMonth([page, bump], (id) => ({
    count: counts[id] ?? null,
    priceAtMonth: null,
  }));

  assert.equal(rows[1].rate, 10);
  assert.equal(rows[1].rateOf?.name, "Page");
});

test("a Sale that is the first step has no rate and no conversion", () => {
  const sale = step("sale", "One-page offer", 99);
  const result = calculateFunnelMonth([sale], () => ({ count: 7, priceAtMonth: 99 }));

  assert.equal(result.rows[0].rate, null);
  assert.equal(
    result.saleConversion,
    null,
    "100% of the people who bought, bought, is not a conversion",
  );
});

test("a step nobody has counted has no rate, and does not zero the next one", () => {
  const page = step("page_views", "Page");
  const optIn = step("opt_ins", "Opt-in");
  const sale = step("sale", "Offer", 50);
  const counts: Record<string, number | null> = {
    [page.id]: 500, [optIn.id]: null, [sale.id]: 25,
  };
  const { rows } = calculateFunnelMonth([page, optIn, sale], (id) => ({
    count: counts[id] ?? null,
    priceAtMonth: null,
  }));

  assert.equal(rows[1].rate, null, "nothing to be a share of");
  assert.equal(rows[2].rate, null, "and a share of nothing is not 0%");
  assert.equal(rows[2].count, 25, "the count itself is untouched");
});

test("a step counted as zero is a real answer, and the next rate is not a crash", () => {
  const page = step("page_views", "Page");
  const sale = step("sale", "Offer", 50);
  const counts: Record<string, number> = { [page.id]: 0, [sale.id]: 0 };
  const { rows } = calculateFunnelMonth([page, sale], (id) => ({
    count: counts[id],
    priceAtMonth: 50,
  }));

  assert.equal(rows[0].count, 0, "zero is a figure somebody typed");
  assert.equal(rows[1].rate, null, "0 ÷ 0 is not 0%");
});

// ---------------------------------------------------------------------------
// The money
// ---------------------------------------------------------------------------

test("revenue is this month's price times the count, on paid steps only", () => {
  const f = sovereign();
  const { rows, revenue } = calculateFunnelMonth(f.steps, f.monthOf);

  assert.equal(rows[0].revenue, null, "a page view is not money");
  assert.equal(rows[1].revenue, null);
  assert.equal(rows[2].revenue, 2700, "100 × £27");
  assert.equal(rows[3].revenue, 480, "40 × £12");
  assert.equal(rows[4].revenue, 1500, "10 × £150");
  assert.equal(revenue, 4680, "and the funnel is the sum of them");
});

test("the price is the one captured that month, never the step's price now", () => {
  // The rule the funnel price has had since 6 October, moved onto the
  // step. Raising a price in December must not move October's report.
  const sale = step("sale", "£27 workbook", 97);
  const { rows } = calculateFunnelMonth([sale], () => ({ count: 100, priceAtMonth: 27 }));

  assert.equal(rows[0].revenue, 2700, "October's price, not today's");
});

test("a paid step with no price captured is a dash, not nothing earned", () => {
  // Dom, 5 October, about the funnel this replaces: "a funnel with no
  // linked offer shows revenue as a dash, not £0". It did not earn
  // nothing — we have no price to work it out with.
  const sale = step("sale", "Unpriced", null);
  const result = calculateFunnelMonth([sale], () => ({ count: 30, priceAtMonth: null }));

  assert.equal(result.rows[0].revenue, null);
  assert.equal(result.revenue, null, "and the funnel's total says so too");
});

test("one priced step among unpriced ones still totals", () => {
  const sale = step("sale", "Priced", 50);
  const bump = step("order_bump", "Unpriced bump", null);
  const counts: Record<string, number> = { [sale.id]: 10, [bump.id]: 4 };
  const prices: Record<string, number | null> = { [sale.id]: 50, [bump.id]: null };
  const result = calculateFunnelMonth([sale, bump], (id) => ({
    count: counts[id],
    priceAtMonth: prices[id],
  }));

  assert.equal(result.revenue, 500, "what is known, added; what is not, left out");
});

// ---------------------------------------------------------------------------
// The summary row
// ---------------------------------------------------------------------------

test("the summary is the top of the funnel, the sale conversion and the money", () => {
  const f = sovereign();
  const result = calculateFunnelMonth(f.steps, f.monthOf);

  assert.equal(result.topOfFunnel, 4000);
  assert.equal(result.saleConversion, 2.5, "100 sales out of 4000 in");
  assert.equal(result.revenue, 4680);
  assert.equal(result.sale?.name, "£27 workbook");
});

test("funnels sort by revenue, and the ones with none go last", () => {
  const rows = [
    { funnel: "quiet", result: { revenue: null } },
    { funnel: "small", result: { revenue: 300 } },
    { funnel: "big", result: { revenue: 9000 } },
    { funnel: "also quiet", result: { revenue: null } },
  ] as Parameters<typeof byRevenue<string>>[0];

  assert.deepEqual(
    byRevenue(rows).map((r) => r.funnel),
    ["big", "small", "quiet", "also quiet"],
    "and the unearning ones keep the order they came in",
  );
});

test("sorting does not edit the list it was given", () => {
  // The caller's array is this month's funnels, read once and used by
  // the summary, the visuals and the year grids.
  const rows = [
    { funnel: "a", result: { revenue: 1 } },
    { funnel: "b", result: { revenue: 2 } },
  ] as Parameters<typeof byRevenue<string>>[0];
  byRevenue(rows);
  assert.deepEqual(rows.map((r) => r.funnel), ["a", "b"]);
});

// ---------------------------------------------------------------------------
// Empty
// ---------------------------------------------------------------------------

test("a funnel with steps and no counts is not filled in", () => {
  const f = sovereign();
  const empty = calculateFunnelMonth(f.steps, () => ({ count: null, priceAtMonth: null }));
  assert.equal(funnelMonthIsEmpty(empty), true);
  assert.equal(funnelMonthIsEmpty(calculateFunnelMonth(f.steps, f.monthOf)), false);
});

test("a single zero counts as filled in", () => {
  // Nothing happened IS the month's answer, and a card that says "not
  // filled in" over a typed zero sends somebody to type it again.
  const page = step("page_views", "Page");
  const result = calculateFunnelMonth([page], () => ({ count: 0, priceAtMonth: null }));
  assert.equal(funnelMonthIsEmpty(result), false);
});

test("a funnel with no steps at all is empty and does not throw", () => {
  const result = calculateFunnelMonth([], () => ({ count: null, priceAtMonth: null }));
  assert.equal(result.topOfFunnel, null);
  assert.equal(result.revenue, null);
  assert.equal(result.sale, null);
  assert.equal(funnelMonthIsEmpty(result), true);
});

// ---------------------------------------------------------------------------
// The kinds themselves
// ---------------------------------------------------------------------------

test("every step type has a kind, and the paid ones are the four that take money", () => {
  // The enum lives in the database and this table lives here, so the
  // thing that goes wrong is one of them gaining a value the other
  // does not have.
  for (const type of STEP_TYPES) {
    assert.ok(STEP_KINDS[type], `${type} has no kind`);
    assert.ok(STEP_KINDS[type].label, `${type} has no label`);
  }
  assert.deepEqual(
    STEP_TYPES.filter(stepIsPaid),
    ["sale", "order_bump", "upsell", "downsell"],
  );
});

test("and only the take rates are measured against the Sale", () => {
  assert.deepEqual(
    STEP_TYPES.filter((t) => STEP_KINDS[t].againstSale),
    ["order_bump", "upsell", "downsell"],
  );
});
