import assert from "node:assert/strict";
import { test } from "node:test";

import type { CategoryKey } from "./categories.ts";
import { categoryShown, shownCategories, shownCharts, shownMetrics } from "./shown.ts";

/**
 * Which sections a client gets (Nina, 27 November).
 *
 * Four small functions, and the reason they are worth tests is that
 * eleven screens now ask them instead of asking the column themselves.
 * The ones that matter are at the bottom: a chart must lose a hidden
 * section's line without losing the line beside it, and a module-level
 * spec must come back out unchanged for the next workspace.
 */

const ws = (...hidden: string[]) => ({ hidden_categories: hidden });

const metric = (key: string, category: CategoryKey) => ({ key, category });

const METRICS = [
  metric("financials_total_revenue", "financials"),
  metric("financials_profit", "financials"),
  metric("offers_revenue_per_offer", "offers"),
  metric("social_media_followers_at_month_end", "social_media"),
];

test("a section nobody turned off is shown", () => {
  assert.equal(categoryShown(ws(), "ads"), true);
  assert.equal(categoryShown(ws("funnels"), "ads"), true);
});

test("and one that was turned off is not", () => {
  assert.equal(categoryShown(ws("ads"), "ads"), false);
  assert.equal(categoryShown(ws("funnels", "ads"), "ads"), false);
});

test("the sections come back in the order they were given in", () => {
  // The tab row, the entry order and the "Still to fill in" list are the
  // same list, and a client reading their report twice should not find
  // the sections in two orders.
  const all = [
    { key: "social_media" as CategoryKey },
    { key: "email" as CategoryKey },
    { key: "ads" as CategoryKey },
    { key: "financials" as CategoryKey },
  ];
  assert.deepEqual(
    shownCategories(all, ws("email")).map((c) => c.key),
    ["social_media", "ads", "financials"],
  );
});

test("a figure goes with its section", () => {
  // "Instagram followers when Social Media is off" — the year grid and
  // the target bars are each one line because of this.
  assert.deepEqual(
    shownMetrics(METRICS, ws("social_media")).map((m) => m.key),
    ["financials_total_revenue", "financials_profit", "offers_revenue_per_offer"],
  );
});

test("nothing hidden takes nothing away", () => {
  assert.equal(shownMetrics(METRICS, ws()).length, METRICS.length);
  assert.equal(shownCategories([{ key: "ads" as CategoryKey }], ws()).length, 1);
});

// ---------------------------------------------------------------------------
// The charts, which are the reason this file exists rather than an inline
// `.includes()` in three more places.
// ---------------------------------------------------------------------------

const CHART = {
  id: "revenue-vs-profit",
  series: [
    { metricKey: "financials_total_revenue", label: "Revenue" },
    { metricKey: "financials_profit", label: "Profit" },
  ],
};

const MIXED = {
  id: "revenue-and-followers",
  series: [
    { metricKey: "financials_total_revenue", label: "Revenue" },
    { metricKey: "social_media_followers_at_month_end", label: "Followers" },
  ],
};

test("a chart whose every line is hidden is not drawn", () => {
  // The Overview's own chart is two Financials figures, on a screen
  // whose category is `overview` — so until today a client without
  // Financials was shown their revenue as a line, titled, under a
  // report with no Financials section in it.
  assert.deepEqual(shownCharts([CHART], METRICS, ws("financials")), []);
});

test("and one whose line is still shown keeps it", () => {
  const kept = shownCharts([MIXED], METRICS, ws("social_media"));
  assert.equal(kept.length, 1, "the chart survives");
  assert.deepEqual(
    kept[0].series.map((s) => s.metricKey),
    ["financials_total_revenue"],
    "without the hidden section's line, and with the other one",
  );
});

test("the chart somebody declared is not edited by having been read", () => {
  // These specs are module-level constants shared by every workspace in
  // the process. Filtered in place, one client with Social Media off
  // would turn that line off for the next request — a bug that would
  // only ever show up under load, on somebody else's report.
  //
  // **Its own spec, not the shared one.** Written against `MIXED` this
  // asserted nothing at all: the test above it had already read `MIXED`,
  // so under a version that DOES filter in place the damage was done
  // before this line captured the "before" — and it passed. Found by
  // mutating `shown.ts` to filter in place, which is the only way that
  // kind of blindness shows up.
  const mine = {
    id: "mine",
    series: [
      { metricKey: "financials_total_revenue", label: "Revenue" },
      { metricKey: "social_media_followers_at_month_end", label: "Followers" },
    ],
  };
  const sameArray = mine.series;

  const kept = shownCharts([mine], METRICS, ws("social_media"));

  assert.equal(mine.series, sameArray, "not even a new array on the spec");
  assert.deepEqual(
    mine.series.map((s) => s.metricKey),
    ["financials_total_revenue", "social_media_followers_at_month_end"],
    "both lines still declared",
  );
  assert.notEqual(kept[0], mine, "what comes back is a copy");
});

test("a chart with nothing hidden comes back as the very same object", () => {
  // Not a detail: it means the ordinary case — every section on, which
  // is every client today — allocates nothing and cannot possibly
  // differ from what was declared.
  const kept = shownCharts([CHART], METRICS, ws("ads"));
  assert.equal(kept[0], CHART);
});

test("a series naming a metric that does not exist is left in, to be found", () => {
  // A typo in a spec is a chart that draws nothing. Dropping it here
  // would make it a chart that is not there at all — the same thing a
  // deliberately hidden section looks like, and therefore unfindable.
  const typo = { id: "typo", series: [{ metricKey: "financials_revenue", label: "Revenue" }] };
  assert.equal(shownCharts([typo], METRICS, ws()).length, 1);
  assert.equal(shownCharts([typo], METRICS, ws("financials")).length, 1);
});
