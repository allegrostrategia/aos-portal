"use client";

import { useActionState, useMemo, useState } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";
import { Badge, Card, SectionTitle } from "@/components/ui/card";
import { formatValue, fromInputValue, toInputValue } from "@/lib/reporting/format";
import { priceCorrection } from "@/lib/reporting/funnel-price";
import {
  retireFunnel,
  saveFunnel,
  type FunnelState,
} from "@/lib/reporting/funnel-actions";
import {
  moveFunnelStep,
  removeFunnelStep,
  saveFunnelStep,
  saveFunnelStepMonth,
  useCurrentStepPrice,
  type StepState,
} from "@/lib/reporting/funnel-step-actions";
import {
  calculateFunnelMonth,
  funnelMonthIsEmpty,
  stepIsPaid,
  STEP_KINDS,
  STEP_TYPES,
  type FunnelStep,
  type FunnelStepType,
} from "@/lib/reporting/funnel-steps";

/**
 * Filling in a client's funnels (Dom, 30 November).
 *
 * **One card per funnel, shut.** The screen this replaces was one wide
 * table with a column per funnel, which on the client it was built for —
 * more than ten funnels — could not be read without scrolling sideways.
 * So each funnel is a `<details>` showing its name and whether this
 * month is filled in, and you open the one you are working on.
 *
 * `<details>` rather than conditional rendering, deliberately: the
 * inputs of a shut card are still in the DOM, so this is still **one
 * form and one save** for every funnel on the screen. Somebody entering
 * four funnels presses save once, as they always have.
 *
 * The filter appears past six funnels. Below that it is a box that
 * saves nobody anything and takes a line of the screen.
 */

export interface EntryStep {
  id: string;
  name: string;
  stepType: FunnelStepType;
  price: number | null;
  sortOrder: number;
  active: boolean;
}

export interface EntryFunnel {
  id: string;
  name: string;
  active: boolean;
  linkedOfferId: string | null;
  steps: EntryStep[];
}

export interface FunnelsEntryProps {
  workspaceId: string;
  month: string;
  monthLabel: string;
  published: boolean;
  previousLabel: string | null;
  currency: string;
  funnels: EntryFunnel[];
  offers: { id: string; name: string; price: number | null }[];
  /** step id → this month's count. */
  counts: Record<string, number | null>;
  /** step id → the price captured for this month. */
  prices: Record<string, number | null>;
  /** step id → last month's count, for the hint under each box. */
  previousCounts: Record<string, number | null>;
  nextHref: string | null;
  nextLabel: string | null;
}

const MONTH_FORM = "funnels-month";
/** Past this many, a list needs a way to get to one. */
const FILTER_FROM = 6;

export function FunnelsEntry(props: FunnelsEntryProps) {
  const [state, action] = useActionState<StepState, FormData>(saveFunnelStepMonth, null);

  const active = useMemo(() => props.funnels.filter((f) => f.active), [props.funnels]);
  const retired = props.funnels.filter((f) => !f.active);

  const [typed, setTyped] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      props.funnels.flatMap((funnel) =>
        funnel.steps.map((step) => [step.id, toInputValue(props.counts[step.id])]),
      ),
    ),
  );
  const [filter, setFilter] = useState("");

  const needle = filter.trim().toLowerCase();
  const shown =
    needle === ""
      ? active
      : active.filter(
          (funnel) =>
            funnel.name.toLowerCase().includes(needle) ||
            // The step names too: "bump" should find the funnel that has
            // one, which is the question somebody with twelve funnels
            // actually asks.
            funnel.steps.some((step) => step.name.toLowerCase().includes(needle)),
        );

  /** This month as typed, not as saved — so the totals move as you type. */
  const resultFor = (funnel: EntryFunnel) =>
    calculateFunnelMonth(
      funnel.steps.filter((s) => s.active),
      (stepId) => ({
        count: fromInputValue(typed[stepId] ?? ""),
        priceAtMonth: props.prices[stepId] ?? null,
      }),
    );

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <SectionTitle aside={`${active.length} ${active.length === 1 ? "funnel" : "funnels"}`}>
          Funnels
        </SectionTitle>
        <p className="text-body text-ink/70">
          Each funnel is the steps you give it, in order — a freebie page, an opt-in, the
          thing it sells, a bump, an upsell. Enter how many people reached or took each
          step this month. A paid step&rsquo;s revenue is that count &times; its price{" "}
          <strong>as it was when the month was saved</strong>, so a later price change
          cannot move a month the client has already read.
        </p>

        {active.length > FILTER_FROM ? (
          <div className="mt-4">
            <label htmlFor="funnel-filter" className="block text-small font-medium text-ink">
              Find a funnel
            </label>
            <input
              id="funnel-filter"
              type="search"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="Name, or a step in it"
              className="mt-1 w-full max-w-sm rounded-xl border border-ink/12 bg-cream-deep px-3.5 py-2.5 text-body text-ink outline-none transition placeholder:text-ink/40 focus:border-orange focus:bg-card focus:ring-2 focus:ring-orange/30"
            />
            <p aria-live="polite" className="mt-1 text-caption text-ink/55">
              {needle === ""
                ? `${active.length} funnels.`
                : `${shown.length} of ${active.length} funnels.`}
            </p>
          </div>
        ) : null}
      </Card>

      {/**
        * **The form holds nothing but its hidden fields**, and every
        * count box joins it by `form={MONTH_FORM}` from wherever it is
        * on the page.
        *
        * Not a style: a funnel's card contains forms of its own — add a
        * step, move one, take the current price — and a `<form>` inside
        * a `<form>` is invalid HTML. The server renders the nesting, the
        * browser's parser refuses it and rebuilds the tree, and React
        * then reports a hydration mismatch and throws the whole page
        * away on the client. Found on 30 November by the console guard,
        * which is the only thing that would have.
        */}
      {shown.map((funnel) => {
          const result = resultFor(funnel);
          const filled = !funnelMonthIsEmpty(result);
          const steps = funnel.steps.filter((s) => s.active);

          return (
            <Card key={funnel.id} as="div" padded={false}>
              <details data-funnel-card={funnel.id} className="group">
                <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-x-4 gap-y-2 p-5 sm:p-6">
                  <span className="min-w-0">
                    <span className="block font-display text-heading font-medium text-ink">
                      {funnel.name}
                    </span>
                    <span className="block truncate text-caption text-ink/55">
                      {steps.length === 0
                        ? "No steps yet — open to build it"
                        : steps.map((s) => s.name).join(" → ")}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-3">
                    {result.revenue === null ? null : (
                      <span className="font-num text-body text-ink">
                        {formatValue(result.revenue, "currency", props.currency)}
                      </span>
                    )}
                    {/* The word, not just the colour: "filled in" is the
                        one thing the shut card has to say. */}
                    <Badge tone={filled ? "sky" : "orange"}>
                      {filled ? "Filled in" : "Not filled in"}
                    </Badge>
                  </span>
                </summary>

                <div className="border-t border-ink/8 p-5 sm:p-6">
                  {steps.length === 0 ? (
                    <p className="text-body text-ink/70">
                      Build this funnel below, then come back and enter the month.
                    </p>
                  ) : (
                    <div className="flex flex-col gap-4">
                      {result.rows.map((row) => (
                        <div
                          key={row.step.id}
                          data-step-row={row.step.id}
                          className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2"
                        >
                          <div className="min-w-0 grow">
                            <label
                              htmlFor={`c-${row.step.id}`}
                              className="block text-small font-medium text-ink"
                            >
                              {row.step.name}
                              <span className="ml-2 font-normal text-ink/50">
                                {STEP_KINDS[row.step.stepType].label}
                              </span>
                            </label>
                            <input
                              id={`c-${row.step.id}`}
                              name={`c:${row.step.id}`}
                              form={MONTH_FORM}
                              // `decimal`, like every other figure box
                              // in the tool: a `numeric` keypad has no
                              // comma, and people paste "2,400".
                              inputMode="decimal"
                              value={typed[row.step.id] ?? ""}
                              disabled={props.published}
                              onChange={(event) =>
                                setTyped((old) => ({
                                  ...old,
                                  [row.step.id]: event.target.value,
                                }))
                              }
                              className="mt-1 w-full max-w-[11rem] rounded-xl border border-ink/12 bg-cream-deep px-3.5 py-2.5 font-num text-body text-ink outline-none transition focus:border-orange focus:bg-card focus:ring-2 focus:ring-orange/30 disabled:cursor-not-allowed disabled:opacity-60"
                            />
                            {props.previousLabel &&
                            props.previousCounts[row.step.id] !== null &&
                            props.previousCounts[row.step.id] !== undefined ? (
                              <p className="mt-1 text-caption text-ink/50">
                                {props.previousLabel}:{" "}
                                {formatValue(props.previousCounts[row.step.id], "count")}
                              </p>
                            ) : null}
                          </div>

                          <div className="shrink-0 text-right">
                            {row.rate === null ? null : (
                              <p className="font-num text-body text-ink">
                                {formatValue(row.rate, "percent")}
                                {row.rateOf ? (
                                  <span className="ml-1 text-caption text-ink/55">
                                    of {row.rateOf.name}
                                  </span>
                                ) : null}
                              </p>
                            )}
                            {stepIsPaid(row.step.stepType) ? (
                              <StepPrice
                                workspaceId={props.workspaceId}
                                month={props.month}
                                step={row.step}
                                stored={props.prices[row.step.id] ?? null}
                                published={props.published}
                                currency={props.currency}
                                revenue={row.revenue}
                              />
                            ) : null}
                          </div>
                        </div>
                      ))}

                      <p className="border-t border-ink/8 pt-3 text-body text-ink">
                        <span className="text-ink/60">This funnel, this month: </span>
                        <span className="font-num font-medium">
                          {formatValue(result.revenue, "currency", props.currency)}
                        </span>
                      </p>
                    </div>
                  )}

                  <StepBuilder
                    workspaceId={props.workspaceId}
                    funnel={funnel}
                    currency={props.currency}
                  />
                </div>
              </details>
            </Card>
          );
        })}

      {shown.length === 0 ? (
        <Card>
          <p className="text-body text-ink/70">
            {active.length === 0
              ? "No funnels set up yet. Add one below."
              : `Nothing matches “${filter.trim()}”.`}
          </p>
        </Card>
      ) : null}

      {/**
        * **The form holds its hidden fields and the save bar, and
        * nothing else.** Every count box joins it by
        * `form={MONTH_FORM}` from inside whichever card it is in.
        *
        * Not a style: a funnel's card contains forms of its own — add a
        * step, move one, take the current price — and a `<form>` inside
        * a `<form>` is invalid HTML. The server renders the nesting, the
        * browser's parser refuses it and rebuilds the tree, and React
        * throws the whole page away on the client with a hydration
        * mismatch. Found on 30 November by the console guard, which is
        * the only thing that would have.
        *
        * The save bar stays INSIDE it so `useFormStatus` still has a
        * form to watch — outside, "Saving…" never appears and the
        * button never disables, which is a double-submit waiting to
        * happen on a slow save.
        */}
      <form id={MONTH_FORM} action={action}>
        <input type="hidden" name="workspace_id" value={props.workspaceId} />
        <input type="hidden" name="month" value={props.month} />
        <SaveBar
          published={props.published}
          state={state}
          nextHref={props.nextHref}
          nextLabel={props.nextLabel}
        />
      </form>

      <Card>
        <SectionTitle>Add a funnel</SectionTitle>
        <FunnelSetup
          workspaceId={props.workspaceId}
          month={props.month}
          funnel={null}
          offers={props.offers}
        />
        {retired.length > 0 ? (
          <div className="mt-5 border-t border-ink/8 pt-4">
            <p className="mb-2 text-small text-ink/60">
              Retired. Their past months are untouched.
            </p>
            <div className="flex flex-col gap-2">
              {retired.map((funnel) => (
                <RetireFunnel
                  key={funnel.id}
                  workspaceId={props.workspaceId}
                  funnel={funnel}
                  restore
                />
              ))}
            </div>
          </div>
        ) : null}
      </Card>
    </div>
  );
}

/**
 * The captured price, and the one way to correct it.
 *
 * Read-only here on purpose: it is what this month's revenue was worked
 * out at, and the route to changing it is a decision somebody makes,
 * not a box they tab through.
 */
function StepPrice({
  workspaceId,
  month,
  step,
  stored,
  published,
  currency,
  revenue,
}: {
  workspaceId: string;
  month: string;
  step: FunnelStep;
  stored: number | null;
  published: boolean;
  currency: string;
  revenue: number | null;
}) {
  const [state, action] = useActionState<StepState, FormData>(useCurrentStepPrice, null);
  const correction = priceCorrection({ stored, published, offerPrice: step.price });

  return (
    <div className="mt-1">
      <p className="font-num text-caption text-ink/55">
        {stored === null
          ? "No price captured yet"
          : `${formatValue(stored, "currency", currency)} each`}
        {revenue === null ? null : (
          <span className="ml-2 text-ink/70">
            = {formatValue(revenue, "currency", currency)}
          </span>
        )}
      </p>
      {correction.offer ? (
        // Its own form, inside the month form's area but not inside it —
        // nested forms are not a thing, so this sits beside the inputs
        // and posts on its own.
        <form action={action} className="mt-1">
          <input type="hidden" name="workspace_id" value={workspaceId} />
          <input type="hidden" name="month" value={month} />
          <input type="hidden" name="step_id" value={step.id} />
          <button
            type="submit"
            className="text-caption text-ink/70 underline underline-offset-4 transition hover:text-ink"
          >
            Use {formatValue(correction.current, "currency", currency)} instead
          </button>
          <span aria-live="polite" className="ml-2 text-caption text-deep-red">
            {state?.error ?? ""}
          </span>
        </form>
      ) : null}
    </div>
  );
}

/** Building the funnel: add a step, rename one, move it, take it out. */
function StepBuilder({
  workspaceId,
  funnel,
  currency,
}: {
  workspaceId: string;
  funnel: EntryFunnel;
  currency: string;
}) {
  const active = funnel.steps.filter((s) => s.active);
  const removed = funnel.steps.filter((s) => !s.active);

  return (
    <details className="group mt-5 border-t border-ink/8 pt-3">
      <summary className="cursor-pointer list-none text-small text-ink/70 underline underline-offset-4 transition hover:text-ink">
        The steps in {funnel.name}
      </summary>

      <div className="mt-3 flex flex-col gap-3">
        {active.map((step, index) => (
          <StepRow
            key={step.id}
            workspaceId={workspaceId}
            funnelId={funnel.id}
            step={step}
            currency={currency}
            first={index === 0}
            last={index === active.length - 1}
          />
        ))}

        <StepRow
          workspaceId={workspaceId}
          funnelId={funnel.id}
          step={null}
          currency={currency}
          first
          last
        />

        {removed.length > 0 ? (
          <div className="border-t border-ink/8 pt-3">
            <p className="mb-2 text-caption text-ink/55">
              Taken out. The months they already have are untouched.
            </p>
            {removed.map((step) => (
              <StepRow
                key={step.id}
                workspaceId={workspaceId}
                funnelId={funnel.id}
                step={step}
                currency={currency}
                first
                last
              />
            ))}
          </div>
        ) : null}
      </div>
    </details>
  );
}

function StepRow({
  workspaceId,
  funnelId,
  step,
  currency,
  first,
  last,
}: {
  workspaceId: string;
  funnelId: string;
  step: EntryStep | null;
  currency: string;
  first: boolean;
  last: boolean;
}) {
  const [state, action] = useActionState<StepState, FormData>(saveFunnelStep, null);
  const [type, setType] = useState<FunnelStepType>(step?.stepType ?? "page_views");

  return (
    <div className="rounded-xl border border-ink/10 p-3">
      <form action={action} className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="workspace_id" value={workspaceId} />
        <input type="hidden" name="funnel_id" value={funnelId} />
        {step ? <input type="hidden" name="step_id" value={step.id} /> : null}

        <div className="min-w-0 grow">
          <label
            htmlFor={`sn-${step?.id ?? "new"}-${funnelId}`}
            className="block text-caption text-ink/55"
          >
            Name
          </label>
          <input
            id={`sn-${step?.id ?? "new"}-${funnelId}`}
            name="name"
            defaultValue={step?.name ?? ""}
            placeholder="Freebie page"
            className="mt-1 w-full rounded-lg border border-ink/12 bg-cream-deep px-3 py-2 text-body text-ink outline-none transition focus:border-orange focus:bg-card"
          />
        </div>

        <div>
          <label
            htmlFor={`st-${step?.id ?? "new"}-${funnelId}`}
            className="block text-caption text-ink/55"
          >
            What kind
          </label>
          <select
            id={`st-${step?.id ?? "new"}-${funnelId}`}
            name="step_type"
            value={type}
            onChange={(event) => setType(event.target.value as FunnelStepType)}
            className="mt-1 rounded-lg border border-ink/12 bg-cream-deep px-3 py-2 text-body text-ink outline-none transition focus:border-orange focus:bg-card"
          >
            {STEP_TYPES.map((value) => (
              <option key={value} value={value}>
                {STEP_KINDS[value].label}
              </option>
            ))}
          </select>
        </div>

        {/* Only where somebody pays. A price box on an opt-in is a
            question with no answer. */}
        {stepIsPaid(type) ? (
          <div>
            <label
              htmlFor={`sp-${step?.id ?? "new"}-${funnelId}`}
              className="block text-caption text-ink/55"
            >
              Price ({currency})
            </label>
            <input
              id={`sp-${step?.id ?? "new"}-${funnelId}`}
              name="price"
              inputMode="decimal"
              defaultValue={toInputValue(step?.price ?? null)}
              className="mt-1 w-28 rounded-lg border border-ink/12 bg-cream-deep px-3 py-2 font-num text-body text-ink outline-none transition focus:border-orange focus:bg-card"
            />
          </div>
        ) : null}

        <StepSubmit idle={step ? "Save" : "Add step"} />
      </form>

      <p className="mt-1 text-caption text-ink/50">{STEP_KINDS[type].hint}</p>

      {step ? (
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
          {step.active ? (
            <>
              <MoveStep
                workspaceId={workspaceId}
                step={step}
                direction="up"
                disabled={first}
              />
              <MoveStep
                workspaceId={workspaceId}
                step={step}
                direction="down"
                disabled={last}
              />
            </>
          ) : null}
          <RemoveStep workspaceId={workspaceId} step={step} restore={!step.active} />
        </div>
      ) : null}

      <p
        aria-live="polite"
        className={`mt-1 text-caption ${state?.error ? "text-deep-red" : "text-ink/60"}`}
      >
        {state?.error ?? state?.notice ?? ""}
      </p>
    </div>
  );
}

function MoveStep({
  workspaceId,
  step,
  direction,
  disabled,
}: {
  workspaceId: string;
  step: EntryStep;
  direction: "up" | "down";
  disabled: boolean;
}) {
  const [, action] = useActionState<StepState, FormData>(moveFunnelStep, null);
  if (disabled) return null;

  return (
    <form action={action}>
      <input type="hidden" name="workspace_id" value={workspaceId} />
      <input type="hidden" name="step_id" value={step.id} />
      <input type="hidden" name="direction" value={direction} />
      <button
        type="submit"
        className="text-caption text-ink/70 underline underline-offset-4 transition hover:text-ink"
      >
        Move {direction}
        <span className="sr-only"> — {step.name}</span>
      </button>
    </form>
  );
}

function RemoveStep({
  workspaceId,
  step,
  restore,
}: {
  workspaceId: string;
  step: EntryStep;
  restore: boolean;
}) {
  const [state, action] = useActionState<StepState, FormData>(removeFunnelStep, null);

  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="workspace_id" value={workspaceId} />
      <input type="hidden" name="step_id" value={step.id} />
      {restore ? <input type="hidden" name="restore" value="1" /> : null}
      <button
        type="submit"
        className="text-caption text-ink/70 underline underline-offset-4 transition hover:text-ink"
      >
        {restore ? "Put back" : "Take out"}
        <span className="sr-only"> — {step.name}</span>
      </button>
      <span aria-live="polite" className="text-caption text-deep-red">
        {state?.error ?? ""}
      </span>
    </form>
  );
}

function StepSubmit({ idle }: { idle: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="secondary" size="sm" disabled={pending}>
      {pending ? "Saving…" : idle}
    </Button>
  );
}

/** Creating a funnel, or renaming one. The steps are built inside it. */
function FunnelSetup({
  workspaceId,
  month,
  funnel,
  offers,
}: {
  workspaceId: string;
  month: string;
  funnel: EntryFunnel | null;
  offers: { id: string; name: string; price: number | null }[];
}) {
  const [state, action] = useActionState<FunnelState, FormData>(saveFunnel, null);

  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="workspace_id" value={workspaceId} />
      <input type="hidden" name="month" value={month} />
      {funnel ? <input type="hidden" name="funnel_id" value={funnel.id} /> : null}

      <div className="min-w-0 grow">
        <label htmlFor={`fn-${funnel?.id ?? "new"}`} className="block text-caption text-ink/55">
          Funnel name
        </label>
        <input
          id={`fn-${funnel?.id ?? "new"}`}
          name="name"
          defaultValue={funnel?.name ?? ""}
          placeholder="Sovereign Femme"
          className="mt-1 w-full rounded-lg border border-ink/12 bg-cream-deep px-3 py-2 text-body text-ink outline-none transition focus:border-orange focus:bg-card"
        />
      </div>

      <div>
        <label htmlFor={`fo-${funnel?.id ?? "new"}`} className="block text-caption text-ink/55">
          Mainly sells
        </label>
        <select
          id={`fo-${funnel?.id ?? "new"}`}
          name="linked_offer_id"
          defaultValue={funnel?.linkedOfferId ?? ""}
          className="mt-1 rounded-lg border border-ink/12 bg-cream-deep px-3 py-2 text-body text-ink outline-none transition focus:border-orange focus:bg-card"
        >
          <option value="">Nothing in particular</option>
          {offers.map((offer) => (
            <option key={offer.id} value={offer.id}>
              {offer.name}
            </option>
          ))}
        </select>
      </div>

      <StepSubmit idle={funnel ? "Save" : "Add funnel"} />

      <p
        aria-live="polite"
        className={`w-full text-caption ${state?.error ? "text-deep-red" : "text-ink/60"}`}
      >
        {state?.error ?? state?.notice ?? ""}
      </p>
    </form>
  );
}

function RetireFunnel({
  workspaceId,
  funnel,
  restore,
}: {
  workspaceId: string;
  funnel: EntryFunnel;
  restore: boolean;
}) {
  const [state, action] = useActionState<FunnelState, FormData>(retireFunnel, null);

  return (
    <form action={action} className="flex items-center gap-3">
      <input type="hidden" name="workspace_id" value={workspaceId} />
      <input type="hidden" name="funnel_id" value={funnel.id} />
      {restore ? <input type="hidden" name="restore" value="1" /> : null}
      <span className="text-body text-ink">{funnel.name}</span>
      <button
        type="submit"
        className="text-small text-ink/70 underline underline-offset-4 transition hover:text-ink"
      >
        {restore ? "Put back" : "Retire"}
      </button>
      <span aria-live="polite" className="text-caption text-deep-red">
        {state?.error ?? ""}
      </span>
    </form>
  );
}

function SaveBar({
  published,
  state,
  nextHref,
  nextLabel,
}: {
  published: boolean;
  state: StepState;
  nextHref: string | null;
  nextLabel: string | null;
}) {
  const { pending } = useFormStatus();

  if (published) {
    return (
      <Card>
        <p className="text-body text-ink/70">
          This month is published, so its figures are read-only. Take it back to draft to
          change them.
        </p>
      </Card>
    );
  }

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p
          aria-live="polite"
          className={`text-small ${state?.error ? "text-deep-red" : "text-ink/60"}`}
        >
          {pending
            ? "Saving…"
            : (state?.error ?? state?.notice ?? "Nothing is saved until you press save.")}
        </p>
        {/* **Save draft, and the way on** — the same ending as every
            other entry screen (Dom, 14 November), in the same order and
            with the same words. A screen that says "Save" where the
            eight beside it say "Save draft" is a screen somebody has to
            read twice. */}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" form={MONTH_FORM} variant="secondary" disabled={pending}>
            Save draft
          </Button>
          {nextHref && nextLabel ? (
            <Button
              type="submit"
              form={MONTH_FORM}
              name="next"
              value={nextHref}
              disabled={pending}
            >
              {nextLabel} &rarr;
            </Button>
          ) : null}
        </div>
      </div>
    </Card>
  );
}
