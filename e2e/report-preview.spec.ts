import { expect, test } from "./quiet.ts";

import {
  expectNothingAdminish,
  requireLocalStack,
  signIn,
  takeBackToDraft,
} from "./helpers.ts";

/**
 * "Preview as client" (Nina, 30 November).
 *
 * The context's own half is `supabase/tests/report-preview.test.mjs`,
 * which proves the four flags and the month list. This is the half it
 * cannot see: that a browser walking the real pages finds **nothing to
 * press** — no entry link, no publish button, no "Still to fill in", no
 * DRAFT badge — and that the preview survives a click.
 *
 * `expectNothingAdminish` is the assertion the client's own spec uses.
 * Reused deliberately: the claim being made is that these two states are
 * the same screen, so they should be checked by the same words.
 *
 * Run it on its own:
 *   npx playwright test report-preview.spec.ts
 */

requireLocalStack();

test("Nina reads a client's report as the client, and comes back", async ({ page }) => {
  test.setTimeout(120_000);
  const { RETAINER, MONTHS, sql } = await import("../scripts/seed-test-db.mjs");

  const ws = sql(
    `select id from public.report_workspaces where business_name = '${RETAINER}'`,
  );
  const aug = MONTHS.aug.slice(0, 7);
  const sept = MONTHS.sep.slice(0, 7);

  /**
   * **September has to be a draft, and the seed is not enough.**
   *
   * The whole test turns on a month the client has not been sent, and
   * the specs in this suite share one database — `published-lock` and
   * `nina-review` both publish months on this client. Run on its own
   * this passed every time; run after them it failed on the Draft
   * badge, which is the kind of failure that reads as a product bug
   * for an hour. Said here instead of hoped for.
   */
  await takeBackToDraft(MONTHS.sep.slice(0, 7));

  await signIn(page, "nina");

  // ------------------------------------------------------------------
  // Before: her own screen, on a month the client has not been sent
  // ------------------------------------------------------------------
  await page.goto(`/reporting?workspace=${ws}&month=${sept}`);
  await expect(page.getByRole("heading", { name: "Monthly Report" })).toBeVisible();
  // "Draft", as `<Badge>` writes it — the uppercase is CSS. The
  // helper's own copy of this had been spelled the other way since
  // 9 October and was matching nothing; see `expectNothingAdminish`.
  await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();

  const wayIn = page.locator(`[data-preview-toggle="${ws}"]`);
  await expect(wayIn, "the way in is on the report page, not only on the card").toHaveCount(1);

  // ------------------------------------------------------------------
  // In
  // ------------------------------------------------------------------
  await wayIn.click();
  await page.waitForURL(/preview=1/);

  const banner = page.locator(`[data-preview-banner="${ws}"]`);
  await expect(banner).toContainText(/Previewing as .+\. This is what they see\./);

  /**
   * **She was reading September, and in a preview there is no September
   * to read.**
   *
   * This is the single most load-bearing assertion in the file:
   * everything else here is a control disappearing, and a control can
   * disappear for nine uninteresting reasons. The month list can only
   * change because the reader did.
   *
   * It stays on the month she asked for rather than snapping to August,
   * which is `resolveMonth`'s own rule and the right one — a client
   * reaching this URL gets this screen, so a preview that showed her a
   * different month would be a preview of a different thing. What they
   * get is the holding card, and the month is gone from the picker.
   */
  await expect(page).toHaveURL(new RegExp(`month=${sept}`));
  await expect(page.getByText(/report is being prepared/i)).toBeVisible();
  await expectNothingAdminish(page);

  const offered = await page
    .locator('[data-month-options] a[href*="month="]')
    .evaluateAll((all) =>
      (all as HTMLAnchorElement[])
        .map((a) => /month=(\d{4}-\d{2})/.exec(a.getAttribute("href") ?? "")?.[1] ?? "")
        .filter(Boolean),
    );
  expect(offered, "the months they were sent are offered").toContain(aug);
  expect(
    [...new Set(offered)].filter((m) => m === sept),
    "and the one they were not is nowhere to click",
  ).toEqual([]);

  // ------------------------------------------------------------------
  // It survives a click, which is the thing that would quietly not work
  // ------------------------------------------------------------------
  await page.goto(`/reporting/financials?workspace=${ws}&month=${aug}&preview=1`);
  await expect(page.getByRole("heading", { name: /financials/i }).first()).toBeVisible();
  await expect(banner, "still previewing one page in").toHaveCount(1);
  await expectNothingAdminish(page);

  /**
   * Every link this page builds carries it too, so a tab click does not
   * silently drop her back into her own session.
   *
   * The banner's own way out is excluded, and it is the only exclusion:
   * it is the single link in a preview that must NOT carry the
   * parameter, which is why the first run of this assertion failed on
   * it. Excluded by its container rather than by its text, so renaming
   * the button cannot quietly widen the hole.
   */
  const links = await page.locator('a[href^="/reporting"]').evaluateAll((all) =>
    (all as HTMLAnchorElement[])
      .filter((a) => a.closest("[data-preview-banner]") === null)
      .map((a) => a.getAttribute("href") ?? ""),
  );
  expect(links.length, "there are links to check").toBeGreaterThan(0);
  expect(
    links.filter((href) => !/[?&]preview=1(&|$)/.test(href)),
    "every reporting link in a preview is still a preview",
  ).toEqual([]);

  // ------------------------------------------------------------------
  // The reply box: drawn as the client sees it, and dead
  // ------------------------------------------------------------------
  await page.goto(`/reporting?workspace=${ws}&month=${aug}&preview=1`);
  const reply = page.getByLabel(/your reply/i);
  await expect(reply, "the client's box is on the page").toHaveCount(1);
  await expect(reply).toBeDisabled();
  await expect(page.getByRole("button", { name: /send/i })).toBeDisabled();

  // ------------------------------------------------------------------
  // A month they cannot see says so, rather than showing them
  // ------------------------------------------------------------------
  await page.goto(`/reporting?workspace=${ws}&month=${sept}&preview=1`);
  await expect(page.getByText(/report is being prepared/i)).toBeVisible();
  await expectNothingAdminish(page);

  // ------------------------------------------------------------------
  // The PDF, which she asked for by name
  // ------------------------------------------------------------------
  await page.goto(`/reporting?workspace=${ws}&month=${aug}&preview=1`);
  await page.getByRole("link", { name: /the pdf they get/i }).click();
  await page.waitForURL(/\/reporting\/print/);
  await expect(page).toHaveURL(/preview=1/);
  await expect(banner, "and it says whose it is").toHaveCount(1);
  // The document's own heading is the month, not the page's name.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/August 2026/);
  await expect(
    page.getByText(/Your month, as published\./),
    "and it is the published month, so the PDF is a report rather than a draft",
  ).toBeVisible();

  // ------------------------------------------------------------------
  // Out, onto the month she was on
  // ------------------------------------------------------------------
  await page.goto(`/reporting?workspace=${ws}&month=${aug}&preview=1`);
  await page.getByRole("link", { name: /exit preview/i }).click();
  await page.waitForURL((url) => !url.search.includes("preview"));

  await expect(page).toHaveURL(new RegExp(`month=${aug}`), { timeout: 15_000 });
  await expect(banner).toHaveCount(0);
  // **The badge, not an entry link.** August is published, and a
  // published month is read-only for everybody (Dom, 7 October) — so
  // "Enter data" is not what coming back out of a preview restores. The
  // Draft/Published badge is: it is the team's working state, and
  // `showDraftState` is one of the four answers preview turns off.
  await expect(page.getByText("Published", { exact: true }).first()).toBeVisible();
  await expect(page.locator(`[data-preview-toggle="${ws}"]`), "and the way back in").toHaveCount(1);
});

/**
 * The other way in, from the screen she sends invitations from.
 *
 * "Before inviting them" is the moment she named, and that moment
 * happens on `/admin/reporting` — so a preview she can only reach from
 * inside the report is a preview she reaches after deciding to send it.
 */
test("the client card offers it, and a member's does not", async ({ page }) => {
  const { RETAINER, SELF_SERVE, sql } = await import("../scripts/seed-test-db.mjs");

  const ws = sql(
    `select id from public.report_workspaces where business_name = '${RETAINER}'`,
  );
  const member = sql(
    `select id from public.report_workspaces where business_name = '${SELF_SERVE}'`,
  );

  await signIn(page, "nina");
  await page.goto("/admin/reporting");

  await expect(page.locator(`[data-preview="${ws}"]`)).toHaveCount(1);
  await expect(
    page.locator(`[data-preview="${member}"]`),
    "a member enters their own figures — there is nobody else to be",
  ).toHaveCount(0);

  await page.locator(`[data-preview="${ws}"]`).click();
  await page.waitForURL(/preview=1/);
  await expect(page.locator(`[data-preview-banner="${ws}"]`)).toHaveCount(1);
});
