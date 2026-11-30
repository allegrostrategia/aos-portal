import { mkdirSync } from "node:fs";

import type { Page } from "@playwright/test";
import { expect, test } from "./quiet.ts";

import { capture, requireLocalStack, signIn } from "./helpers.ts";

/**
 * "Preview as client", photographed for Nina (30 November).
 *
 * Her ask, word for word: **"Demo – Lemon Studio with two sections
 * unticked and one month unpublished."** Both halves are set up here
 * rather than left to the seed, and both are put back at the end — the
 * demo workspace is a fixture Nina looks at, and leaving it trimmed
 * would quietly change what every other screenshot of it shows.
 *
 * October, because it is the fullest published month: the year grid is
 * twelve figures rather than eleven dashes and every chart has
 * something to draw.
 *
 * **For a human eye, not for an assertion** — but not assertion-free
 * either. Four `expect`s, each one guarding against the photograph being
 * of the wrong thing: a shot of a report that still has Ads in it, or
 * of Nina's own screen, is worse than no shot at all because it looks
 * like evidence.
 *
 * Run it on its own:
 *   npx playwright test report-preview-shots.spec.ts
 */

requireLocalStack();

const OUT = "docs/nina-review/screens-preview";
const BUSINESS = "Demo – Lemon Studio";
/** The fullest published month. */
const MONTH = "2026-10";
/** Taken back to draft, so the client has a month they cannot read. */
const WITHHELD = "2026-09";
/** Two sections she unticks. Both own a tab, a tile and a year row. */
const OFF = ["trial_reels", "ads"];

async function shot(page: Page, name: string, width: string) {
  mkdirSync(OUT, { recursive: true });
  await capture(page, `${OUT}/${name}-${width === "phone" ? "phone" : "desktop"}.png`);
}

test("a trimmed report, previewed as the client", async ({ page }, info) => {
  test.setTimeout(180_000);
  const w = info.project.name === "phone" ? "phone" : "desktop";
  const { sql } = await import("../scripts/seed-test-db.mjs");

  const ws = sql(
    `select id from public.report_workspaces where business_name = '${BUSINESS}' limit 1;`,
  ).trim();
  test.skip(ws === "", "the demo workspace is not seeded locally");

  const before = sql(
    `select coalesce(array_to_string(hidden_categories, ','), '')
       from public.report_workspaces where id = '${ws}';`,
  ).trim();
  /**
   * Who published the month being taken back, so it can be put back
   * exactly as it was.
   *
   * **Both columns or neither**: `report_periods_published_by_who` is a
   * check constraint, and restoring the timestamp alone is refused. The
   * first run of this spec failed in its own `finally` for that reason
   * and left the fixture unpublished, which is the one outcome a
   * teardown must not have.
   */
  const publisher = sql(
    `select coalesce(published_by::text, '')
       from public.report_periods
      where workspace_id = '${ws}' and month = '${WITHHELD}-01';`,
  ).trim();
  const publishedAt = sql(
    `select coalesce(published_at::text, '')
       from public.report_periods
      where workspace_id = '${ws}' and month = '${WITHHELD}-01';`,
  ).trim();

  try {
    sql(`
      update public.report_workspaces
         set hidden_categories = '{${OFF.join(",")}}'::public.report_category[]
       where id = '${ws}';
      update public.report_periods
         set published_at = null, published_by = null
       where workspace_id = '${ws}' and month = '${WITHHELD}-01';
    `);

    await signIn(page, "nina");

    // ----------------------------------------------------------------
    // 1. The card the preview is reached from
    // ----------------------------------------------------------------
    await page.goto("/admin/reporting");
    await expect(page.locator(`[data-preview="${ws}"]`)).toHaveCount(1);
    await expect(
      page.locator(`[data-sections="${ws}"]`),
      "the card says what they do not get",
    ).toContainText(/Trial Reels/);
    await shot(page, "01-admin-card", w);

    // ----------------------------------------------------------------
    // 2. Her own screen, for comparison — same month, her controls
    // ----------------------------------------------------------------
    await page.goto(`/reporting?workspace=${ws}&month=${MONTH}`);
    await expect(page.getByRole("heading", { name: "Monthly Report" })).toBeVisible();
    await shot(page, "02-nina-overview", w);

    // ----------------------------------------------------------------
    // 3. The same month as the client reads it
    // ----------------------------------------------------------------
    await page.goto(`/reporting?workspace=${ws}&month=${MONTH}&preview=1`);
    await expect(page.locator(`[data-preview-banner="${ws}"]`)).toContainText(
      /Previewing as .+\. This is what they see\./,
    );
    await expect(
      page.getByRole("link", { name: "Ads", exact: true }),
      "a section they do not get has no tab",
    ).toHaveCount(0);
    await shot(page, "03-preview-overview", w);

    // ----------------------------------------------------------------
    // 4. A section page, still previewing
    // ----------------------------------------------------------------
    await page.goto(`/reporting/social-media?workspace=${ws}&month=${MONTH}&preview=1`);
    await expect(page.getByRole("heading", { name: /social media/i }).first()).toBeVisible();
    await shot(page, "04-preview-social-media", w);

    await page.goto(`/reporting/financials?workspace=${ws}&month=${MONTH}&preview=1`);
    await expect(page.getByRole("heading", { name: /financials/i }).first()).toBeVisible();
    await shot(page, "05-preview-financials", w);

    // ----------------------------------------------------------------
    // 5. The PDF, which she asked for by name
    // ----------------------------------------------------------------
    await page.goto(`/reporting/print?workspace=${ws}&month=${MONTH}&preview=1`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/October 2026/);
    const headings = await page.locator("h2").allInnerTexts();
    expect(
      headings.filter((h) => /^Ads$|^Trial Reels$/.test(h.trim())),
      "and the PDF is trimmed too",
    ).toEqual([]);
    await shot(page, "06-preview-pdf", w);

    // ----------------------------------------------------------------
    // 6. The month she has not sent them
    // ----------------------------------------------------------------
    await page.goto(`/reporting?workspace=${ws}&month=${WITHHELD}&preview=1`);
    await expect(page.getByText(/report is being prepared/i)).toBeVisible();
    await shot(page, "07-preview-month-not-sent", w);
  } finally {
    // **Always, even on a failure.** A fixture left trimmed is a
    // fixture that quietly changes every other screenshot of it.
    sql(`
      update public.report_workspaces
         set hidden_categories = '{${before}}'::public.report_category[]
       where id = '${ws}';
      update public.report_periods
         set published_at = ${publishedAt === "" ? "null" : `'${publishedAt}'`},
             published_by = ${publisher === "" ? "null" : `'${publisher}'`}
       where workspace_id = '${ws}' and month = '${WITHHELD}-01';
    `);
  }
});
