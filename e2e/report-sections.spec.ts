import type { Page } from "@playwright/test";
import { expect, test } from "./quiet.ts";
import { mkdirSync } from "node:fs";

import { A_MISSING_PAGE, expectsConsoleErrors } from "./quiet.ts";
import { capture, requireLocalStack, signIn } from "./helpers.ts";

/**
 * A report with only the sections this client gets (Nina, 27 November).
 *
 * "Not every retainer client needs every part of the report." The
 * database half is `report-sections.test.mjs` and the helper's own half
 * is `shown.test.ts`; this is the half neither can see — that a section
 * turned off is **gone from the page** rather than sitting there empty.
 *
 * **Before, then after, and that is not padding.** Five of the six
 * places checked here would pass on an empty fixture: there is no Email
 * tile on a client with no email figures either, and an absence that
 * was already an absence proves nothing about the change. So the figures
 * and the targets go in first, the report is read with everything on,
 * and only then is anything turned off.
 *
 * Run it on its own:
 *   npx playwright test report-sections.spec.ts
 */

requireLocalStack();

const OUT = "docs/nina-review/screens-trimmed";

/**
 * What this client does not get.
 *
 * Five off and four on, which is more than a real client would turn off
 * — the point is to leave one section of each shape standing: a
 * row-backed one (Offers), a platform-backed one (Social Media), a
 * month-level one (Leads & Conversions) and the grids (Financials).
 *
 * Email is in the list because it owns a headline tile and a year row,
 * and Client Experience because the target bar hangs off it. Without
 * those two, nothing would have been proved about either.
 */
const OFF = [
  { label: "Trial Reels", slug: "trial-reels" },
  { label: "Funnels", slug: "funnels" },
  { label: "Ads", slug: "ads" },
  { label: "Email", slug: "email" },
  { label: "Client Experience", slug: "client-experience" },
];
const ON = [
  { label: "Social Media", slug: "social-media" },
  { label: "Leads & Conversions", slug: "leads-conversions" },
  { label: "Offers", slug: "offers" },
  { label: "Financials", slug: "financials" },
];

async function shot(page: Page, name: string, w: string) {
  mkdirSync(OUT, { recursive: true });
  await capture(page, `${OUT}/${name}-${w === "phone" ? "phone" : "desktop"}.png`);
}

/** The card for one business, so a locator cannot drift onto another. */
function cardFor(page: Page, business: string) {
  return page.locator(".rounded-card").filter({ hasText: business }).first();
}

/**
 * A section's way in, wherever this width keeps it.
 *
 * Two controls, one at each width: tabs from `sm` up, and below it a
 * `<details>` picker — eleven tabs in a sideways scroller left the
 * current one off a 390px screen.
 *
 * **Found by href, and by neither role nor text.** A link inside a shut
 * `<details>` is not in the accessibility tree and neither is one in a
 * `display: none` nav, so `getByRole("link")` found nothing at all on a
 * phone — both controls are always in the DOM and only one of them is
 * ever showing. Text is no better: `hasText` is a case-insensitive
 * substring, so "Ads" matches "Leads & Conversions".
 */
function wayInto(page: Page, slug: string) {
  return page.locator(
    `[data-tabs] a[href*="/reporting/${slug}"], [data-section-picker] a[href*="/reporting/${slug}"]`,
  );
}

const flat = async (page: Page) =>
  (await page.locator("body").innerText()).replace(/\s+/g, " ");

test.beforeEach(async () => {
  const { seed } = await import("../scripts/seed-test-db.mjs");
  await seed({ quiet: true });
});

/**
 * **One test for the whole thing, deliberately.**
 *
 * The same reason `client-set-up.spec.ts` is one test: a failing test
 * restarts the worker, `beforeEach` reseeds, and every test after it
 * then looks for sections that are back on. Three red tests, one cause,
 * and none of the messages saying so.
 */
test("Nina turns five sections off, and they go from the report", async ({ page }, info) => {
  test.setTimeout(150_000);
  const w = info.project.name === "phone" ? "phone" : "desktop";
  const { RETAINER, MONTHS, PEOPLE, sql } = await import("../scripts/seed-test-db.mjs");

  const ws = sql(
    `select id from public.report_workspaces where business_name = '${RETAINER}'`,
  );
  const nina = sql(`select id from auth.users where email = '${PEOPLE.nina.email}'`);
  const sept = MONTHS.sep.slice(0, 7);

  /**
   * Two standing targets, and a figure for the Email tile.
   *
   * The seed has neither, and without them this test could not tell a
   * section that had been turned off from one that was empty all along
   * — which is also how the target bars came to be the one place on the
   * Overview that never asked about hidden sections.
   *
   * Neither is deleted when its section goes (nothing here is), so both
   * are exactly the kind of thing that goes on being drawn.
   */
  sql(`
    insert into public.report_targets (workspace_id, metric_key, target_value)
    values ('${ws}', 'leads_conversions_new_clients', 8),
           ('${ws}', 'client_experience_renewals_and_upsells', 4)
      on conflict do nothing;
    insert into public.report_values (workspace_id, month, metric_key, value, entered_by)
    values ('${ws}', '${MONTHS.jul}', 'email_list_size_at_month_end', 1800, '${nina}'),
           ('${ws}', '${MONTHS.aug}', 'email_list_size_at_month_end', 2000, '${nina}'),
           ('${ws}', '${MONTHS.sep}', 'email_list_size_at_month_end', 2150, '${nina}')
      on conflict do nothing;
  `);

  // ------------------------------------------------------------------
  // Before: everything on, and every one of these really is on the page
  // ------------------------------------------------------------------
  await signIn(page, "nina");
  await page.goto(`/reporting?workspace=${ws}&month=${sept}`);
  await expect(page.getByRole("heading", { name: "Monthly Report" })).toBeVisible();

  const before = await flat(page);
  expect(before, "nine sections to finish").toMatch(/of 9 done/);
  expect(before, "and the Overview's chart, which is two Financials figures").toMatch(
    /Revenue vs profit/,
  );
  expect(before, "the Email tile").toMatch(/Email list/);
  expect(before, "and a bar for the Client Experience target").toMatch(
    /Renewals and upsells/,
  );
  await expect(
    page.locator('[data-year-row="email_list_size_at_month_end"]'),
    "and a year of the email list",
  ).toHaveCount(1);
  for (const { label, slug } of [...ON, ...OFF]) {
    // Two, not one: both controls are in the DOM at every width and
    // only one of them is showing. "Not none" is the question.
    await expect(wayInto(page, slug), `${label} has a way in`).not.toHaveCount(0);
  }
  await shot(page, "01-before-all-nine", w);

  // ------------------------------------------------------------------
  // Nina's side: the checklist on their card
  // ------------------------------------------------------------------
  await page.goto("/admin/reporting");
  await expect(page.getByRole("heading", { name: "Reporting clients" })).toBeVisible();

  const card = cardFor(page, RETAINER);
  await card.locator("summary").filter({ hasText: "Edit details" }).click();

  const sections = card.locator("form").filter({ hasText: "Untick anything this client" });
  await expect(sections).toContainText("nothing is deleted");
  await expect(sections.locator('input[name="shown"]')).toHaveCount(9);
  await expect(
    sections.locator('input[name="shown"]:checked'),
    "all nine, which is what every client starts as",
  ).toHaveCount(9);
  await shot(page, "02-checklist-all-on", w);

  for (const { label } of OFF) {
    await sections.getByRole("checkbox", { name: label, exact: true }).uncheck();
  }
  await shot(page, "03-checklist-trimmed", w);

  await sections.getByRole("button", { name: "Save the sections" }).click();
  await expect(sections).toContainText(`gets ${ON.length} of 9 sections`);
  await expect(sections, "and says what hiding does not do").toContainText(
    "Nothing was deleted",
  );

  // Said on the card itself, so "what does this client get" is answered
  // from the list without opening anything.
  await page.reload();
  const line = cardFor(page, RETAINER).locator(`[data-sections="${ws}"]`);
  await expect(line).toContainText("Turned off:");
  for (const { label } of OFF) await expect(line).toContainText(label);
  await shot(page, "04-admin-card", w);

  // ------------------------------------------------------------------
  // After: the same screen, and the five are gone from all of it
  // ------------------------------------------------------------------
  await page.goto(`/reporting?workspace=${ws}&month=${sept}`);
  await expect(page.getByRole("heading", { name: "Monthly Report" })).toBeVisible();

  const after = await flat(page);
  // **The complaint that started this**: four sections on, so four is
  // the denominator — not nine with five of them unfinishable.
  expect(after, "four to finish, not nine").toMatch(new RegExp(`of ${ON.length} done`));
  expect(after).not.toMatch(/of 9 done/);
  expect(after, "no tile for a section they do not get").not.toMatch(/Email list/);
  expect(after, "and no target bar for one either").not.toMatch(/Renewals and upsells/);
  await expect(
    page.locator('[data-year-row="email_list_size_at_month_end"]'),
    "nor a year of it",
  ).toHaveCount(0);
  await expect(
    page.locator('[data-year-row="leads_conversions_new_clients"]'),
    "while a section they do get keeps its year",
  ).toHaveCount(1);
  expect(after, "and its target bar").toMatch(/New clients/);

  for (const { label, slug } of OFF) {
    await expect(wayInto(page, slug), `no way in to ${label}`).toHaveCount(0);
  }
  for (const { label, slug } of ON) {
    await expect(wayInto(page, slug), `${label} is still there`).not.toHaveCount(0);
  }
  for (const key of ["trial_reels", "funnels", "ads", "email", "client_experience"]) {
    await expect(
      page.locator(`[data-completion="${key}"]`),
      `${key} is not on the list to fill in`,
    ).toHaveCount(0);
  }
  await expect(page.locator("[data-completion]")).toHaveCount(ON.length);
  await shot(page, "05-trimmed-nina", w);

  // ------------------------------------------------------------------
  // And what the client themselves opens
  // ------------------------------------------------------------------
  await signIn(page, "client");
  await page.goto("/reporting");
  await expect(page.getByRole("heading", { name: "Monthly Report" })).toBeVisible();

  for (const { label, slug } of OFF) {
    await expect(wayInto(page, slug), `${label} is not theirs`).toHaveCount(0);
  }
  for (const { slug } of ON) await expect(wayInto(page, slug)).not.toHaveCount(0);
  expect(await flat(page), "and no Email tile on their own report").not.toMatch(
    /Email list/,
  );
  await shot(page, "06-trimmed-client", w);

  /**
   * The PDF is the same report, so it holds the same sections.
   *
   * **Read off the headings, not the words.** Looking for the labels
   * anywhere in the text said "Ads is in the PDF" about a document
   * whose only section was Leads & Conversions — "Leads" contains
   * "ads", and "New leads from email" contains "email". The sections of
   * this document are its `h2`s.
   */
  await page.goto("/reporting/print");
  await expect(page.getByText(/Print this page/)).toBeVisible();
  const headings = (await page.locator("h2").allInnerTexts()).map((h) => h.trim());
  for (const { label } of OFF) {
    expect(headings, `${label} is not a section of the PDF`).not.toContain(label);
  }
  expect(
    headings,
    "and a section they do get is",
  ).toContain("Leads & Conversions");
  await shot(page, "07-trimmed-pdf", w);

  /**
   * The last of the five places, which needs a sixth section off.
   *
   * "Revenue vs profit" is declared on the Overview and is two
   * Financials figures, so it is the one chart on this screen that can
   * outlive its own section — and Financials is deliberately NOT in the
   * five above, because the grids are what a client most often keeps.
   * Done here, after the screenshots, so it does not change the report
   * Nina is being shown.
   */
  await signIn(page, "nina");
  await page.goto("/admin/reporting");
  const last = cardFor(page, RETAINER);
  await last.locator("summary").filter({ hasText: "Edit details" }).click();
  const theirs = last.locator("form").filter({ hasText: "Untick anything this client" });
  await theirs.getByRole("checkbox", { name: "Financials", exact: true }).uncheck();
  await theirs.getByRole("button", { name: "Save the sections" }).click();
  await expect(theirs).toContainText("gets 3 of 9 sections");

  await page.goto(`/reporting?workspace=${ws}&month=${sept}`);
  await expect(page.getByRole("heading", { name: "Monthly Report" })).toBeVisible();
  expect(
    await flat(page),
    "no chart of a section they do not have",
  ).not.toMatch(/Revenue vs profit/);

  // And no way in by hand to a section that is not theirs. The browser
  // logs the 404 it asked for, which the console guard would otherwise
  // fail the test over — said out loud rather than switched off.
  expectsConsoleErrors(page, "a hidden section's page must 404", A_MISSING_PAGE);
  const refused = await page.goto("/reporting/ads");
  expect(refused?.status(), "a hidden section's page is not found").toBe(404);
});
