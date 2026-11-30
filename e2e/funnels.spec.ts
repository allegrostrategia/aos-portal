import type { Page } from "@playwright/test";
import { expect, test } from "./quiet.ts";

import { expectNothingAdminish, requireLocalStack, signIn } from "./helpers.ts";

/**
 * Funnels as a step builder (Dom, 30 November).
 *
 * The arithmetic is `funnel-steps.test.ts` and the actions are
 * `supabase/tests/funnels.test.mjs`. This is the half neither can see:
 * that the two screens are **readable with more than ten funnels on
 * them**, which is the complaint the rebuild started from — "Marcella's
 * many funnels make it unreadable" — and that nothing on either of them
 * scrolls sideways at desktop width.
 *
 * Run it on its own:
 *   npx playwright test funnels.spec.ts
 */

requireLocalStack();

/**
 * Nothing scrolls sideways.
 *
 * The page itself, and every scroller on it — the year grids are
 * `overflow-x-auto`, so a page that does not scroll can still contain
 * something that does, which is the same complaint one level in.
 *
 * Measured rather than eyeballed, and at both widths: a phone is
 * allowed to scroll a wide table, so this only asserts it at desktop.
 */
/** Open one funnel's card by name, not by position. */
async function openCard(page: Page, name: string) {
  await page
    .locator("[data-funnel-card]")
    .filter({ hasText: name })
    .first()
    .locator("summary")
    .first()
    .click();
}

async function nothingScrollsSideways(page: Page, where: string) {
  const overflowing = await page.evaluate(() => {
    const out: string[] = [];
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth + 1) {
      out.push(`the page itself (${root.scrollWidth} > ${root.clientWidth})`);
    }
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("*"))) {
      const style = getComputedStyle(el);
      if (!/auto|scroll/.test(style.overflowX)) continue;
      if (el.scrollWidth > el.clientWidth + 1) {
        out.push(
          `${el.tagName.toLowerCase()}.${el.className.toString().slice(0, 40)} ` +
            `(${el.scrollWidth} > ${el.clientWidth})`,
        );
      }
    }
    return out;
  });

  expect(overflowing, `${where} scrolls sideways at desktop width`).toEqual([]);
}

const PRESSURE = "Pressure test funnel";

/**
 * Take the twelve away again.
 *
 * **Called before as well as after.** They are created by SQL rather
 * than by the seed, so a run that fell over between the two would leave
 * fourteen funnels in the fixture — which is how the two tests above
 * this came to be looking at fourteen cards and failing on a count.
 * Steps before funnels: `parent_entity_id` is ON DELETE RESTRICT.
 */
async function clearManyFunnels(ws: string) {
  const { sql } = await import("../scripts/seed-test-db.mjs");
  sql(`
    delete from public.report_values v
     using public.report_entities s, public.report_entities f
     where v.entity_id = s.id and s.parent_entity_id = f.id
       and f.workspace_id = '${ws}' and f.name like '${PRESSURE}%';
    delete from public.report_entities s
     using public.report_entities f
     where s.parent_entity_id = f.id
       and f.workspace_id = '${ws}' and f.name like '${PRESSURE}%';
    delete from public.report_entities
     where workspace_id = '${ws}' and entity_type = 'funnel' and name like '${PRESSURE}%';
  `);
}

/** Twelve funnels of four steps each, which is the case this is for. */
async function manyFunnels(ws: string, nina: string, month: string) {
  const { sql } = await import("../scripts/seed-test-db.mjs");
  await clearManyFunnels(ws);

  for (let i = 1; i <= 12; i += 1) {
    const name = `${PRESSURE} ${String(i).padStart(2, "0")}`;
    sql(`
      insert into public.report_entities (workspace_id, entity_type, name)
      values ('${ws}', 'funnel', '${name}');

      insert into public.report_entities
        (workspace_id, entity_type, name, parent_entity_id, step_type, sort_order, price)
      select '${ws}', 'funnel_step', s.name, f.id, s.kind::public.report_funnel_step_type,
             s.ord, s.price
        from public.report_entities f,
             (values ('Landing page', 'page_views', 1, null::numeric),
                     ('Opt-in', 'opt_ins', 2, null),
                     ('The offer', 'sale', 3, ${100 + i}),
                     ('Bump', 'order_bump', 4, 19)) as s(name, kind, ord, price)
       where f.workspace_id = '${ws}' and f.entity_type = 'funnel' and f.name = '${name}';

      insert into public.report_values
        (workspace_id, month, metric_key, entity_id, value, entered_by)
      select '${ws}', '${month}', 'funnels_step_count', s.id,
             case s.step_type
               when 'page_views' then ${1000 + i * 37}
               when 'opt_ins' then ${300 + i * 11}
               when 'sale' then ${20 + i}
               else ${5 + i}
             end,
             '${nina}'
        from public.report_entities s
        join public.report_entities f on f.id = s.parent_entity_id
       where f.name = '${name}';

      insert into public.report_values
        (workspace_id, month, metric_key, entity_id, value, entered_by)
      select '${ws}', '${month}', 'funnels_step_price_at_month', s.id, s.price, '${nina}'
        from public.report_entities s
        join public.report_entities f on f.id = s.parent_entity_id
       where f.name = '${name}' and s.price is not null;
    `);
  }
}

test("a funnel reads as its steps, with the take rate out of the sales", async ({ page }) => {
  const { RETAINER, MONTHS, sql } = await import("../scripts/seed-test-db.mjs");
  const ws = sql(
    `select id from public.report_workspaces where business_name = '${RETAINER}'`,
  );
  const sept = MONTHS.sep.slice(0, 7);

  await signIn(page, "nina");
  await page.goto(`/reporting/funnels?workspace=${ws}&month=${sept}`);

  const summary = page.locator("table").first();
  await expect(summary).toContainText("Webinar funnel");
  await expect(summary).toContainText("Unlinked funnel");

  const card = page.locator("#funnel-" + (await sql(
    `select id from public.report_entities
      where workspace_id = '${ws}' and entity_type = 'funnel' and name = 'Webinar funnel'`,
  )));

  /**
   * **The bump is 3 of 8 sales, not 3 of 500 registrations.**
   *
   * The assertion the whole rebuild turns on. Measured against the step
   * above, this row would read 0.6% — a believable number about the
   * wrong population, on a report nobody would query.
   */
  await expect(card).toContainText("37.5%");
  await expect(card).toContainText("of Signature programme");

  // And the money: 8 × £500 captured + 3 × £27.
  await expect(card).toContainText("£4,081");
});

test("a published month keeps the price it was sent with", async ({ page }) => {
  const { RETAINER, MONTHS, sql } = await import("../scripts/seed-test-db.mjs");
  const ws = sql(
    `select id from public.report_workspaces where business_name = '${RETAINER}'`,
  );

  await signIn(page, "nina");
  // July was saved at £500 and published; the step now sells for £800.
  await page.goto(`/reporting/funnels?workspace=${ws}&month=${MONTHS.jul.slice(0, 7)}`);
  await expect(page.getByText("£5,000").first()).toBeVisible();

  // And its entry screen is read-only, which is where the lock lives:
  // Nina passes the database guard on purpose (she is the only person
  // who can unpublish), so the screen is what says "take it back first".
  await page.goto(`/reporting/enter/funnels?workspace=${ws}&month=${MONTHS.jul.slice(0, 7)}`);
  await expect(page.getByText(/this month is published/i)).toBeVisible();
  await expect(page.getByRole("button", { name: "Save draft" })).toHaveCount(0);
});

test("the entry screen is one shut card per funnel, and it says which are done", async ({
  page,
}) => {
  const { RETAINER, MONTHS, sql } = await import("../scripts/seed-test-db.mjs");
  const ws = sql(
    `select id from public.report_workspaces where business_name = '${RETAINER}'`,
  );
  const sept = MONTHS.sep.slice(0, 7);

  await signIn(page, "nina");
  await page.goto(`/reporting/enter/funnels?workspace=${ws}&month=${sept}`);

  const cards = page.locator("[data-funnel-card]");
  await expect(cards).not.toHaveCount(0);

  // Shut, which is the whole point with twelve of them: the inputs are
  // in the DOM (one form, one save) and not on the screen.
  for (const card of await cards.all()) {
    expect(await card.evaluate((el) => (el as HTMLDetailsElement).open)).toBe(false);
  }
  await expect(page.getByText("Filled in").first()).toBeVisible();

  // Open one and the steps are there to type into. `.first()` on the
  // summary, not on the card: a card holds a second `<details>` of its
  // own — the step builder — so the bare locator is two elements.
  await openCard(page, "Webinar funnel");
  await expect(page.getByLabel(/Webinar page/i)).toBeVisible();
});

test("saving a month writes a count against each step", async ({ page }) => {
  const { RETAINER, MONTHS, sql } = await import("../scripts/seed-test-db.mjs");
  const ws = sql(
    `select id from public.report_workspaces where business_name = '${RETAINER}'`,
  );
  const sept = MONTHS.sep.slice(0, 7);

  await signIn(page, "nina");
  await page.goto(`/reporting/enter/funnels?workspace=${ws}&month=${sept}`);
  await openCard(page, "Webinar funnel");

  const box = page.getByLabel(/Webinar page/i);
  await box.fill("2222");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText(/^Saved\./)).toBeVisible();

  const stored = sql(`
    select v.value::int from public.report_values v
      join public.report_entities s on s.id = v.entity_id
      join public.report_entities f on f.id = s.parent_entity_id
     where v.month = '${MONTHS.sep}' and v.metric_key = 'funnels_step_count'
       and s.name = 'Webinar page' and f.name = 'Webinar funnel';
  `).trim();
  expect(stored).toBe("2222");
});

test("the client sees funnels once published, and nothing of the team's", async ({ page }) => {
  const { RETAINER, MONTHS, sql } = await import("../scripts/seed-test-db.mjs");
  const ws = sql(
    `select id from public.report_workspaces where business_name = '${RETAINER}'`,
  );

  await signIn(page, "client");
  await page.goto(`/reporting/funnels?workspace=${ws}&month=${MONTHS.jul.slice(0, 7)}`);

  await expect(page.getByText("Webinar funnel").first()).toBeVisible();
  await expectNothingAdminish(page);
});

/**
 * Twelve funnels, which is the complaint this rebuild started from.
 *
 * Both screens, both widths, and the measurement is the point: "makes
 * it unreadable" was about a sideways scroll, so the test is a
 * measurement of one rather than a screenshot somebody looks at.
 */
test("twelve funnels, and neither screen scrolls sideways", async ({ page }, info) => {
  test.setTimeout(180_000);
  const { RETAINER, MONTHS, PEOPLE, sql } = await import("../scripts/seed-test-db.mjs");
  const ws = sql(
    `select id from public.report_workspaces where business_name = '${RETAINER}'`,
  );
  const nina = sql(`select id from auth.users where email = '${PEOPLE.nina.email}'`);
  const sept = MONTHS.sep.slice(0, 7);

  await manyFunnels(ws, nina, MONTHS.sep);

  try {
  await signIn(page, "nina");

  // --- the report ---------------------------------------------------
  await page.goto(`/reporting/funnels?workspace=${ws}&month=${sept}`);
  await expect(page.getByRole("heading", { name: "Funnels" }).first()).toBeVisible();

  // Twelve new ones and the two from the seed.
  const summaryRows = page.locator("[data-funnel-row]");
  await expect(summaryRows).toHaveCount(14);

  // Sorted by what each one made, which is the order somebody reads
  // fourteen funnels in.
  const revenues = await page.locator("[data-funnel-row] td:last-child").allInnerTexts();
  const numbers = revenues
    .map((text) => Number(text.replace(/[^0-9.]/g, "")))
    .filter((n) => Number.isFinite(n) && n > 0);
  expect(numbers, "revenue descending").toEqual([...numbers].sort((a, b) => b - a));

  // Each funnel has a card of its own, which the summary links to.
  await expect(page.locator('[id^="funnel-"]')).toHaveCount(14);

  if (info.project.name !== "phone") await nothingScrollsSideways(page, "the funnels report");

  // Opening a year grid is where a scroller could appear.
  await page.locator("details summary").filter({ hasText: /month by month/ }).first().click();
  if (info.project.name !== "phone") {
    await nothingScrollsSideways(page, "the funnels report with a year grid open");
  }

  // --- the entry screen ---------------------------------------------
  await page.goto(`/reporting/enter/funnels?workspace=${ws}&month=${sept}`);
  await expect(page.locator("[data-funnel-card]")).toHaveCount(14);

  // Past six funnels, there is a way to get to one.
  const find = page.getByLabel(/find a funnel/i);
  await expect(find).toBeVisible();
  await find.fill("funnel 07");
  await expect(page.locator("[data-funnel-card]")).toHaveCount(1);

  // Including by a step's name, which is the question somebody with
  // fourteen funnels actually asks. Thirteen, not twelve: the seeded
  // Webinar funnel has a "Bump: workbook" on it too, which is the
  // right answer and the reason this is not a count of the ones this
  // test made.
  await find.fill("Bump");
  await expect(page.locator("[data-funnel-card]")).toHaveCount(13);

  await find.fill("");
  if (info.project.name !== "phone") await nothingScrollsSideways(page, "the funnels entry screen");

  // And with one open, which is the state it is used in.
  await openCard(page, `${PRESSURE} 01`);
  if (info.project.name !== "phone") {
    await nothingScrollsSideways(page, "the funnels entry screen with a card open");
  }
  } finally {
    // Always. The fixture is shared with every other spec in the run,
    // and fourteen funnels in it is a count assertion somewhere else
    // failing for a reason nothing names.
    await clearManyFunnels(ws);
  }
});
