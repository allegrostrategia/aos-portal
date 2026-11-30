-- aOS Reporting — a funnel is an ordered list of steps (Dom, 30 November).
--
-- NOT YET APPLIED. Shown to Dom first, per §13.
--
-- §5.5 gave every funnel the same three figures — landing page views,
-- opt-ins, purchases — plus four optional ones bolted on beside them.
-- Real funnels are not that shape. Marcella's Sovereign Femme runs
-- freebie → low-ticket offer → order bump → upsell → upsell, and the old
-- model could hold the first three of those and silently flatten the
-- rest into "order bumps taken: 41" with nothing to say which bump.
--
-- So a funnel becomes a list its owner builds: any number of steps, in
-- an order they choose, each with a type, a name, and — where somebody
-- pays — a price.
--
-- **Nothing is deleted, and that is most of this file.** Every funnel
-- figure already entered is copied onto a step at the bottom, so
-- September and October stand exactly as the client read them, and the
-- figures they were copied FROM stay where they are (rule 7). The old
-- metrics are retired rather than dropped, which is a new column and the
-- honest version of what "retired" has meant everywhere else here.

-- ---------------------------------------------------------------------
-- What kind of step it is
-- ---------------------------------------------------------------------

-- The order matters only to a human reading `\dT+`: the rate rules are in
-- `src/lib/reporting/funnel-steps.ts`, which is where anything that reads
-- these makes its decision.
--
-- `sale`, `order_bump`, `upsell` and `downsell` are the ones somebody pays
-- for, so they are the ones that carry a price. The other four count
-- people, not money.
create type public.report_funnel_step_type as enum (
  'page_views',
  'opt_ins',
  'sale',
  'order_bump',
  'upsell',
  'downsell',
  'call_booked',
  'other'
);

comment on type public.report_funnel_step_type is
  'What one step of a funnel is. Paid types (sale, order_bump, upsell, downsell) carry a price; the rest count people. Which step a rate is measured against is decided in src/lib/reporting/funnel-steps.ts — a bump and an upsell are measured against the funnel''s Sale step, everything else against the step before it.';

-- ---------------------------------------------------------------------
-- The two columns a step needs
-- ---------------------------------------------------------------------

alter table public.report_entities
  add column if not exists parent_entity_id uuid
    references public.report_entities (id) on delete restrict,
  add column if not exists step_type public.report_funnel_step_type;

comment on column public.report_entities.parent_entity_id is
  'The funnel a step belongs to. Only funnel_step rows have one. `on delete restrict` rather than cascade: nothing here is deleted, and a cascade would be a way for a funnel to take a year of a client''s figures with it.';

comment on column public.report_entities.step_type is
  'Which kind of step this is. Null for everything that is not a funnel_step.';

-- ---------------------------------------------------------------------
-- Each type carries only its own setup, still
-- ---------------------------------------------------------------------

-- **`price` is no longer offers-only**, which is the one existing
-- constraint this feature has to reopen: a paid step has a price of its
-- own, and it is not the linked offer's. `pricing_model` and
-- `hourly_cost` stay offers-only — a step is not sold on a recurrence and
-- nobody delivers an order bump by the hour.
alter table public.report_entities
  drop constraint report_entities_offer_fields;

alter table public.report_entities
  add constraint report_entities_offer_fields
    check (entity_type = 'offer' or (pricing_model is null and hourly_cost is null)),

  add constraint report_entities_price_fields
    check (entity_type in ('offer', 'funnel_step') or price is null),

  -- Both directions, deliberately. Without the second half a funnel could
  -- carry a `step_type` and a parent and look like a step to half the
  -- code that reads it.
  add constraint report_entities_step_fields
    check (
      (entity_type = 'funnel_step') = (step_type is not null)
      and (entity_type = 'funnel_step') = (parent_entity_id is not null)
    );

-- ---------------------------------------------------------------------
-- A name is unique within whatever it belongs to
-- ---------------------------------------------------------------------

-- The old rule was one name per (workspace, type), which for steps would
-- mean one funnel in the whole client could have a step called "Sale".
-- So steps are unique within their funnel and everything else keeps the
-- rule it had.
alter table public.report_entities
  drop constraint report_entities_workspace_id_entity_type_name_key;

create unique index report_entities_name_key
  on public.report_entities (workspace_id, entity_type, name)
  where entity_type <> 'funnel_step';

create unique index report_entities_step_name_key
  on public.report_entities (parent_entity_id, name)
  where entity_type = 'funnel_step';

-- Every read of a funnel's steps is "this parent, in order".
create index report_entities_step_idx
  on public.report_entities (parent_entity_id, sort_order)
  where entity_type = 'funnel_step';

-- ---------------------------------------------------------------------
-- A step's parent is a funnel, and it is the same client's
-- ---------------------------------------------------------------------

-- The same guard `linked_offer_id` already has, for the same reason: a
-- foreign key says the row exists, not that it is the right kind of row
-- or that it belongs to the person writing it.
create or replace function public.guard_report_entity_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type public.report_entity_type;
  v_workspace uuid;
begin
  if new.linked_offer_id is not null then
    select entity_type, workspace_id into v_type, v_workspace
    from public.report_entities where id = new.linked_offer_id;

    if v_type <> 'offer' then
      raise exception 'A funnel can only be linked to an offer';
    end if;

    if v_workspace <> new.workspace_id then
      raise exception 'A funnel can only be linked to an offer in the same workspace';
    end if;
  end if;

  if new.parent_entity_id is not null then
    select entity_type, workspace_id into v_type, v_workspace
    from public.report_entities where id = new.parent_entity_id;

    if v_type <> 'funnel' then
      raise exception 'A step can only belong to a funnel';
    end if;

    if v_workspace <> new.workspace_id then
      raise exception 'A step can only belong to a funnel in the same workspace';
    end if;
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- A metric that has been replaced, kept
-- ---------------------------------------------------------------------

-- Nothing here is deleted (rule 7), and until today that rule had no way
-- of reaching `report_metrics`: a metric was either listed or gone, and
-- gone would have taken the figures entered against it down with it —
-- `report_values.metric_key` is a foreign key to this table.
--
-- So a replaced metric is retired. Its rows stay readable, its past
-- months keep their figures, and every screen that asks "what does this
-- category hold" leaves it out.
alter table public.report_metrics
  add column if not exists retired_at timestamptz;

comment on column public.report_metrics.retired_at is
  'When this metric stopped being asked for. Its figures stay — report_values.metric_key points here — and every entry screen, report page and completion count leaves it out. Set once, by a migration, never by the app.';

-- ---------------------------------------------------------------------
-- The two figures a step has
-- ---------------------------------------------------------------------

insert into public.report_metrics
  (key, category, label, input_type, unit, good_direction, entity_type, formula, sort_order)
values
  ('funnels_step_count', 'funnels', 'People at this step',
   'core', 'count', 'up', 'funnel_step', null, 17),

  -- The same rule, and for the same reason, as the funnel price it
  -- replaces (6 October): revenue is count × price, and reading the
  -- price as it stands now rewrites a month the client was sent. So it
  -- is captured on the first save of that step's month and a published
  -- month never moves it. `optional`, so it does not count towards
  -- "Still to fill in" — nobody types it.
  ('funnels_step_price_at_month', 'funnels', 'Step price that month',
   'optional', 'currency', 'none', 'funnel_step',
   'Captured when the month is saved, from the step''s price at the time. A later price change does not move it.',
   18);

-- ---------------------------------------------------------------------
-- Carry every funnel figure already entered onto a step
-- ---------------------------------------------------------------------

/*
 * Dom: "Carry over existing funnel figures as Page views → Opt-ins →
 * Sale (with the existing price) so September and October for Marcella
 * and the demo are intact. Nothing deleted."
 *
 * Those three are made for every funnel. The other four are made only
 * where a funnel actually has figures against them — and they are made,
 * rather than dropped, because dropping them would change a published
 * report. A client who was sent "Order bumps taken: 41" in September
 * would open September and find it gone, which is the one thing a
 * migration carrying figures forward must not do.
 *
 * A loop rather than seven insert-selects: each step has to be created
 * and then have its own figures copied onto it, and matching a step back
 * to the metric it came from by name afterwards is the kind of join that
 * works until somebody renames a step.
 */
do $$
declare
  v_funnel record;
  v_source record;
  v_step uuid;
  v_order integer;
  v_price numeric;
  -- In funnel order. `always` is Dom's three; the rest earn their place
  -- by having a figure somewhere.
  v_sources constant jsonb := jsonb_build_array(
    jsonb_build_object('key','funnels_landing_page_views','type','page_views','name','Landing page views','always',true),
    jsonb_build_object('key','funnels_opt_ins',            'type','opt_ins',   'name','Opt-ins',            'always',true),
    jsonb_build_object('key','funnels_sales_page_views',   'type','page_views','name','Sales page views',   'always',false),
    jsonb_build_object('key','funnels_checkouts_started',  'type','other',     'name','Checkouts started',  'always',false),
    jsonb_build_object('key','funnels_purchases',          'type','sale',      'name','Sale',               'always',true),
    jsonb_build_object('key','funnels_order_bumps_taken',  'type','order_bump','name','Order bump',         'always',false),
    jsonb_build_object('key','funnels_upsells_taken',      'type','upsell',    'name','Upsell',             'always',false)
  );
begin
  for v_funnel in
    select f.id, f.workspace_id, f.linked_offer_id,
           (select o.name from public.report_entities o where o.id = f.linked_offer_id) as offer_name,
           (select o.price from public.report_entities o where o.id = f.linked_offer_id) as offer_price
      from public.report_entities f
     where f.entity_type = 'funnel'
  loop
    v_order := 0;

    for v_source in select * from jsonb_array_elements(v_sources) as e(j) loop
      -- Skip an optional source this funnel has never used.
      if not (v_source.j->>'always')::boolean
         and not exists (
           select 1 from public.report_values v
            where v.entity_id = v_funnel.id
              and v.metric_key = v_source.j->>'key'
              and v.value is not null
         )
      then
        continue;
      end if;

      v_order := v_order + 1;

      -- The Sale step is named for the offer it sells, because that is
      -- what the old model meant by "purchases" — and it carries that
      -- offer's price, which is the "(with the existing price)" half of
      -- the instruction.
      v_price := null;
      if v_source.j->>'type' = 'sale' then
        v_price := v_funnel.offer_price;
      end if;

      insert into public.report_entities
        (workspace_id, entity_type, name, parent_entity_id, step_type, sort_order, price)
      values (
        v_funnel.workspace_id,
        'funnel_step',
        case
          when v_source.j->>'type' = 'sale' and v_funnel.offer_name is not null
            then v_funnel.offer_name
          else v_source.j->>'name'
        end,
        v_funnel.id,
        (v_source.j->>'type')::public.report_funnel_step_type,
        v_order,
        v_price
      )
      returning id into v_step;

      -- Its months. `entered_by` is carried from the row it came from,
      -- so "who entered this" survives the move.
      insert into public.report_values
        (workspace_id, month, metric_key, entity_id, value, entered_by)
      select v.workspace_id, v.month, 'funnels_step_count', v_step, v.value, v.entered_by
        from public.report_values v
       where v.entity_id = v_funnel.id
         and v.metric_key = v_source.j->>'key'
         and v.value is not null;

      -- And, for the Sale step, the price each of those months was
      -- captured with — not the price now. That is the whole reason
      -- `funnels_offer_price_at_month` exists.
      if v_source.j->>'type' = 'sale' then
        insert into public.report_values
          (workspace_id, month, metric_key, entity_id, value, entered_by)
        select v.workspace_id, v.month, 'funnels_step_price_at_month', v_step, v.value, v.entered_by
          from public.report_values v
         where v.entity_id = v_funnel.id
           and v.metric_key = 'funnels_offer_price_at_month'
           and v.value is not null;
      end if;
    end loop;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- The metrics the steps replace
-- ---------------------------------------------------------------------

-- Retired, not dropped: the figures above were copied FROM these rows and
-- the originals stay exactly where they were. Nothing asks for them any
-- more, and nothing draws them.
update public.report_metrics
   set retired_at = now()
 where key in (
   'funnels_landing_page_views',
   'funnels_opt_ins',
   'funnels_sales_page_views',
   'funnels_checkouts_started',
   'funnels_purchases',
   'funnels_order_bumps_taken',
   'funnels_upsells_taken',
   'funnels_opt_in_rate',
   'funnels_sales_page_conversion',
   'funnels_checkout_completion',
   'funnels_overall_conversion',
   'funnels_order_bump_take_rate',
   'funnels_upsell_take_rate',
   'funnels_funnel_revenue',
   'funnels_revenue_per_visitor',
   'funnels_offer_price_at_month'
 );
