# Funnels as a step builder — the migration, before it is applied

**Nothing here has been applied to live.** Dom, 30 November: *"Bring me
all the migration SQL once, with screenshots, before applying anything
to live."* This is that. Both files are in `supabase/migrations/`,
applied to the local stack and to the in-process test database (636
database tests pass against them), and to nothing else.

Screenshots of what it produces: `docs/nina-review/screens-funnels/`.

---

## Two files, and why it cannot be one

`20261130100000_a_funnel_step_is_a_thing.sql` is one line:

```sql
alter type public.report_entity_type add value if not exists 'funnel_step';
```

Postgres allows `alter type … add value` inside a transaction, but the
new value **cannot be used** until that transaction has committed — and
both `supabase db push` and the test harness run each migration file as
one transaction. Put together with the file below, they fail with
*"unsafe use of new value of enum type"*, on the machine of whoever
applies them next rather than here.

`20261130100100_a_funnel_is_the_steps_it_has.sql` is everything else.

---

## What it changes

**A new enum.** `report_funnel_step_type`: `page_views`, `opt_ins`,
`sale`, `order_bump`, `upsell`, `downsell`, `call_booked`, `other`. The
four that take money are `sale`, `order_bump`, `upsell`, `downsell`, and
they are the ones that carry a price.

**Two columns on `report_entities`**: `parent_entity_id` (the funnel a
step belongs to, `on delete restrict`) and `step_type`. A constraint
makes both present exactly when `entity_type = 'funnel_step'` and absent
otherwise, so a funnel cannot carry a step's fields and look like a step
to half the code that reads it.

**One existing constraint reopened.** `report_entities_offer_fields`
said price belongs to offers alone. A paid step has a price of its own,
so that check is split: `pricing_model` and `hourly_cost` stay
offers-only, and `price` is now allowed on an offer or a step.

**The unique name rule changes shape.** It was one name per (client,
type), which for steps would mean one funnel in the whole client could
have a step called "Sales page". Now: everything that is not a step
keeps the old rule, and a step is unique **within its funnel**.

**A guard trigger extended.** `guard_report_entity_link` already checked
that a funnel's linked offer is an offer and the same client's; it now
checks the same two things for a step's parent.

**Two new metrics**: `funnels_step_count` (core, per step) and
`funnels_step_price_at_month` (optional, per step — captured when the
month is saved, never moved by a later price change).

**`report_metrics` gains `retired_at`.** Nothing in aOS is deleted, and
until now that rule had no way of reaching the metric list: a metric was
either listed or gone, and gone would have taken the figures entered
against it with it (`report_values.metric_key` is a foreign key to this
table). Sixteen funnel metrics are retired by this migration. Their rows
stay, their figures stay, and `getMetrics()` stops returning them.

---

## What it does to the data

The backfill copies every funnel figure already entered onto a step. For
each funnel, in order:

| Source metric | Becomes a step | Kind | Always? |
|---|---|---|---|
| `funnels_landing_page_views` | Landing page views | `page_views` | yes |
| `funnels_opt_ins` | Opt-ins | `opt_ins` | yes |
| `funnels_sales_page_views` | Sales page views | `page_views` | only if it has figures |
| `funnels_checkouts_started` | Checkouts started | `other` | only if it has figures |
| `funnels_purchases` | *the linked offer's name*, or "Sale" | `sale` | yes |
| `funnels_order_bumps_taken` | Order bump | `order_bump` | only if it has figures |
| `funnels_upsells_taken` | Upsell | `upsell` | only if it has figures |

The first, second and fifth are the three Dom named. **The other four
are carried rather than dropped**, and that is a deliberate departure
from the letter of the instruction: a client who was sent "Order bumps
taken: 41" in September would otherwise open September and find it gone,
which is the one thing a migration carrying figures forward must not do.
Say the word if you would rather they went.

The Sale step takes the linked offer's current price as its own price,
and each month's `funnels_offer_price_at_month` becomes that month's
`funnels_step_price_at_month` — so **every past month keeps the price it
was worked out at**, and September and October for Marcella and the demo
read exactly as they do now.

**Nothing is deleted.** Every row the backfill reads from stays where it
is.

### What to expect, before you run it

This is read-only. Run it against live first and the numbers tell you
how much the backfill will create:

```sql
select w.business_name,
       count(distinct f.id)                                   as funnels,
       count(distinct v.metric_key) filter (
         where v.metric_key in (
           'funnels_landing_page_views','funnels_opt_ins',
           'funnels_sales_page_views','funnels_checkouts_started',
           'funnels_purchases','funnels_order_bumps_taken',
           'funnels_upsells_taken')
       )                                                      as kinds_of_step,
       count(v.id) filter (
         where v.metric_key in (
           'funnels_landing_page_views','funnels_opt_ins',
           'funnels_sales_page_views','funnels_checkouts_started',
           'funnels_purchases','funnels_order_bumps_taken',
           'funnels_upsells_taken')
       )                                                      as figures_to_copy
  from public.report_entities f
  join public.report_workspaces w on w.id = f.workspace_id
  left join public.report_values v on v.entity_id = f.id
 where f.entity_type = 'funnel'
 group by w.business_name
 order by w.business_name;
```

`funnels` × `kinds_of_step` is roughly how many step rows will be
created; `figures_to_copy` is how many `report_values` rows will be
added.

### Afterwards

Two checks, both read-only:

```sql
-- Every funnel has steps, and every step has a parent of the right kind.
select count(*) as funnels_without_steps
  from public.report_entities f
 where f.entity_type = 'funnel'
   and not exists (select 1 from public.report_entities s
                    where s.parent_entity_id = f.id);

-- The copy is complete: one step figure for every funnel figure.
select
  (select count(*) from public.report_values
    where metric_key in ('funnels_landing_page_views','funnels_opt_ins',
      'funnels_sales_page_views','funnels_checkouts_started',
      'funnels_purchases','funnels_order_bumps_taken','funnels_upsells_taken')
      and value is not null)                              as before,
  (select count(*) from public.report_values
    where metric_key = 'funnels_step_count')              as after;
```

`after` should equal `before`.

---

## The order to apply them in

1. `20261130100000_a_funnel_step_is_a_thing.sql`
2. `20261130100100_a_funnel_is_the_steps_it_has.sql`
3. **Then** push the code. Not before: the app reads
   `funnels_step_count`, which does not exist until step 2.

Per `aos-db-push-needs-a-tty`, `npm run db:push` can hang silently on
this machine — the Management API query endpoint is the route that
works, writing the `supabase_migrations.schema_migrations` row by hand
afterwards, then diffing `pg_get_functiondef` for
`guard_report_entity_link` against the file on disk.

---

## What is not in the migration

The demo workspace. `node scripts/demo/run.mjs --target=live` rebuilds
it with the new three-funnel set, and it is a fixture rather than a
client, so it is a separate decision and a separate run.
