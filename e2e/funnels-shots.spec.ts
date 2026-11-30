import { mkdirSync } from "node:fs";

import type { Page } from "@playwright/test";
import { expect, test } from "./quiet.ts";

import { capture, requireLocalStack, signIn } from "./helpers.ts";

/**
 * The rebuilt funnels, photographed for Dom (30 November).
 *
 * "Bring me all the migration SQL once, with screenshots, before
 * applying anything to live." Two sets, because the two things he asked
 * to see are different:
 *
 *   · the **demo**, whose Low-Ticket Workbook is the shape the rebuild
 *     was for — a sales page, a £27 offer, an order bump and an upsell;
 *   · **fourteen funnels**, which is the complaint it started from.
 *
 * Run it on its own, after seeding the demo:
 *   node scripts/demo/run.mjs --target=local
 *   npx playwright test funnels-shots.spec.ts
 */

requireLocalStack();

const OUT = "docs/nina-review/screens-funnels";
const DEMO = "Demo – Lemon Studio";
const PRESSURE = "Shots funnel";

async function shot(page: Page, name: string, width: string) {
  mkdirSync(OUT, { recursive: true });
  await capture(page, `${OUT}/${name}-${width === "phone" ? "phone" : "desktop"}.png`);
}

test("the demo's funnels, as a client reads them", async ({ page }, info) => {
  test.setTimeout(120_000);
  const w = info.project.name === "phone" ? "phone" : "desktop";
  const { sql } = await import("../scripts/seed-test-db.mjs");

  const ws = sql(
    `select id from public.report_workspaces where business_name = '${DEMO}' limit 1;`,
  ).trim();
  test.skip(ws === "", "the demo workspace is not seeded locally");

  await signIn(page, "nina");

  await page.goto(`/reporting/funnels?workspace=${ws}&month=2026-10`);
  await expect(page.getByRole("heading", { name: "Funnels" }).first()).toBeVisible();
  await shot(page, "01-report", w);

  // The year grid, which is per funnel and folded away until wanted.
  await page.locator("details summary").filter({ hasText: /month by month/ }).first().click();
  await shot(page, "02-report-year-open", w);

  // The entry screen: one shut card per funnel.
  await page.goto(`/reporting/enter/funnels?workspace=${ws}&month=2026-10`);
  await expect(page.locator("[data-funnel-card]")).not.toHaveCount(0);
  await shot(page, "03-entry-collapsed", w);

  // One open, with the step builder under it — the four-step funnel
  // with a bump and an upsell that Dom asked the demo to carry.
  await page
    .locator("[data-funnel-card]")
    .filter({ hasText: "Low-Ticket Workbook" })
    .first()
    .locator("summary")
    .first()
    .click();
  await shot(page, "04-entry-open", w);

  await page
    .locator("details summary")
    .filter({ hasText: /The steps in Low-Ticket Workbook/ })
    .first()
    .click();
  await shot(page, "05-step-builder", w);

  // And the document the client keeps.
  await page.goto(`/reporting/print?workspace=${ws}&month=2026-10`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/October 2026/);
  await shot(page, "06-pdf", w);
});

test("fourteen funnels, which is the complaint this started from", async ({ page }, info) => {
  test.setTimeout(180_000);
  const w = info.project.name === "phone" ? "phone" : "desktop";
  const { RETAINER, MONTHS, PEOPLE, sql } = await import("../scripts/seed-test-db.mjs");

  const ws = sql(
    `select id from public.report_workspaces where business_name = '${RETAINER}'`,
  );
  const nina = sql(`select id from auth.users where email = '${PEOPLE.nina.email}'`);

  const clear = () =>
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

  clear();
  try {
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
        select '${ws}', '${MONTHS.sep}', 'funnels_step_count', s.id,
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
        select '${ws}', '${MONTHS.sep}', 'funnels_step_price_at_month', s.id, s.price, '${nina}'
          from public.report_entities s
          join public.report_entities f on f.id = s.parent_entity_id
         where f.name = '${name}' and s.price is not null;
      `);
    }

    await signIn(page, "nina");

    await page.goto(`/reporting/funnels?workspace=${ws}&month=${MONTHS.sep.slice(0, 7)}`);
    await expect(page.locator("[data-funnel-row]")).toHaveCount(14);
    await shot(page, "07-fourteen-report", w);

    await page.goto(`/reporting/enter/funnels?workspace=${ws}&month=${MONTHS.sep.slice(0, 7)}`);
    await expect(page.locator("[data-funnel-card]")).toHaveCount(14);
    await shot(page, "08-fourteen-entry", w);

    await page.getByLabel(/find a funnel/i).fill("Bump");
    await shot(page, "09-fourteen-filtered", w);
  } finally {
    clear();
  }
});
