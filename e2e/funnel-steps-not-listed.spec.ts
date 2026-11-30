import { expect, test } from "./quiet.ts";

import { requireLocalStack, signIn } from "./helpers.ts";

/**
 * A funnel step is not one of the client's *things* (Dom, 30 November).
 *
 * `report_entities` holds offers, funnels, ad campaigns, social
 * platforms — and now steps, which are a different kind of row: a step
 * belongs **inside** a funnel, and every screen that lists "the things
 * this client has" has to leave it out. Marcella has twelve funnels, so
 * getting this wrong is not a cosmetic slip: the targets screen would
 * offer forty-two targets, one per step, in place of twelve.
 *
 * Nothing here is clever. One step with a name nothing else could have,
 * then every screen that lists entities, asserting the name is not on
 * it. The test is the list — if a screen is added that lists entities,
 * it belongs in `SCREENS` below.
 *
 * Run it on its own:
 *   npx playwright test funnel-steps-not-listed.spec.ts
 */

requireLocalStack();

/** A name no offer, funnel, campaign or platform could plausibly have. */
const MARKER = "Zzz Step Marker Only";

const SCREENS: [string, string][] = [
  ["the Overview", "/reporting"],
  ["Offers", "/reporting/offers"],
  ["the Offers entry screen, and its offer picker", "/reporting/enter/offers"],
  ["Leads & Conversions", "/reporting/leads-conversions"],
  ["Social Media", "/reporting/social-media"],
  ["Ads", "/reporting/ads"],
  ["Email", "/reporting/email"],
  ["Trial Reels", "/reporting/trial-reels"],
  ["Client Experience", "/reporting/client-experience"],
  ["Financials, and its year view", "/reporting/financials"],
  ["the Financials entry screen, and its row pickers", "/reporting/enter/financials"],
  ["Targets", "/reporting/targets"],
  ["Benchmarks", "/reporting/benchmarks"],
  ["Settings, and its potential-revenue offer picker", "/reporting/settings"],
];

test("a funnel step is listed on Funnels and nowhere else", async ({ page }) => {
  test.setTimeout(180_000);
  const { RETAINER, MONTHS, sql } = await import("../scripts/seed-test-db.mjs");

  const ws = sql(
    `select id from public.report_workspaces where business_name = '${RETAINER}'`,
  );
  const sept = MONTHS.sep.slice(0, 7);

  const clear = () =>
    sql(`
      delete from public.report_values
       where entity_id in (select id from public.report_entities
                            where workspace_id = '${ws}' and name = '${MARKER}');
      delete from public.report_entities
       where workspace_id = '${ws}' and name = '${MARKER}';
    `);

  clear();
  try {
    sql(`
      insert into public.report_entities
        (workspace_id, entity_type, name, parent_entity_id, step_type, sort_order, price)
      select '${ws}', 'funnel_step', '${MARKER}', f.id, 'upsell', 9, 199
        from public.report_entities f
       where f.workspace_id = '${ws}' and f.entity_type = 'funnel'
         and f.name = 'Webinar funnel';
    `);

    await signIn(page, "nina");

    for (const [where, path] of SCREENS) {
      await page.goto(`${path}?workspace=${ws}&month=${sept}`);
      await page.getByRole("heading").first().waitFor();
      await expect(
        page.getByText(MARKER, { exact: false }),
        `a funnel step is listed on ${where}`,
      ).toHaveCount(0);
    }

    /**
     * The PDF is its own case, and it is not "nowhere".
     *
     * The document holds the funnels report, so the Funnels section of
     * it draws the steps — that is the feature. What it must not do is
     * let one leak into another section's figure list or year grid,
     * which is what Dom's list is about. So the assertion is scoped:
     * inside `[data-section="funnels"]`, yes; anywhere else in the
     * document, no.
     */
    await page.goto(`/reporting/print?workspace=${ws}&month=${sept}`);
    await page.getByRole("heading").first().waitFor();
    await expect(
      page.locator('[data-section="funnels"]').getByText(MARKER, { exact: false }),
      "the PDF's Funnels section draws the step, which is the point",
    ).not.toHaveCount(0);
    await expect(
      page.locator('section[data-section]:not([data-section="funnels"])').getByText(MARKER, {
        exact: false,
      }),
      "a funnel step is in another section of the PDF",
    ).toHaveCount(0);

    // And the one screen it SHOULD be on, so the sweep above is not
    // passing because the step was never created.
    await page.goto(`/reporting/enter/funnels?workspace=${ws}&month=${sept}`);
    await page
      .locator("[data-funnel-card]")
      .filter({ hasText: "Webinar funnel" })
      .first()
      .locator("summary")
      .first()
      .click();
    await expect(
      page.getByText(MARKER, { exact: false }).first(),
      "the step is real, and the entry screen does list it",
    ).toBeVisible();

    // The Financials CSV is a download rather than a screen, and it is
    // built from the ledger — but it is on Dom's list, so it is asked.
    const csv = await page.request.get(
      `/reporting/export/financials?workspace=${ws}&month=${MONTHS.sep}`,
    );
    expect(csv.ok(), "the CSV downloads").toBe(true);
    expect((await csv.text()).includes(MARKER), "a funnel step is in the CSV").toBe(false);
  } finally {
    clear();
  }
});
