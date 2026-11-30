import { formatValue } from "@/lib/reporting/format";
import { STEP_KINDS, type StepResult } from "@/lib/reporting/funnel-steps";
import { EDGE, SEPARATOR, fillFor } from "./palette.ts";

/**
 * A funnel, as the steps its owner built (Dom, 30 November).
 *
 * The house funnel — stacked trapezoids narrowing step by step, the
 * figures listed beside them — rebuilt to draw a list rather than the
 * fixed three stages `FunnelChart` draws. That one is still right where
 * it is used (the launch page, Social Media), and the difference is the
 * reason this is a second component rather than a prop on the first:
 *
 * **`FunnelChart` works its own percentages out, as a share of the row
 * above.** That is true of a page → opt-in → sale funnel and false the
 * moment there is an order bump in it: a bump is a share of the SALES,
 * not of whatever happens to sit above it in the list. Here every rate
 * arrives already decided by `calculateFunnelMonth`, with the name of
 * the step it is out of, and this file does no arithmetic at all beyond
 * the width of a shape.
 *
 * Plain SVG, server-rendered, no library — the same as the other four.
 */

const HEIGHT = 48;
const GAP = 4;
const WIDTH = 180;
/** A sliver still has to be visible. */
const MIN_SHARE = 0.08;

export function FunnelStepsChart({
  rows,
  currency,
}: {
  rows: StepResult[];
  currency: string;
}) {
  const drawn = rows.filter(
    (row): row is StepResult & { count: number } => row.count !== null,
  );
  const blank = rows.filter((row) => row.count === null);

  if (drawn.length === 0) {
    return (
      <p className="text-body text-ink/60">
        Nothing entered for this funnel yet this month.
      </p>
    );
  }

  const top = drawn[0].count;
  const share = (value: number) =>
    top > 0 ? Math.max(MIN_SHARE, Math.min(1, value / top)) : MIN_SHARE;

  const totalHeight = drawn.length * HEIGHT + (drawn.length - 1) * GAP;

  return (
    <div>
      <div className="flex items-start gap-4">
        {/* One step is a bar, not a funnel. Drawing a single trapezoid
            with nothing to narrow against is a picture of nothing. */}
        {drawn.length < 2 ? null : (
          <svg
            aria-hidden="true"
            viewBox={`0 0 ${WIDTH} ${totalHeight}`}
            height={totalHeight}
            // Squashed rather than scaled on a phone, for the reason
            // `FunnelChart` gives: each row is drawn at the height of the
            // list row beside it, and a uniform scale would take the two
            // out of line.
            preserveAspectRatio="none"
            className="w-[88px] shrink-0 sm:w-[140px]"
          >
            {drawn.map((row, i) => {
              const topShare = share(row.count);
              const bottomShare =
                i + 1 < drawn.length ? share(drawn[i + 1].count) : topShare;
              const y = i * (HEIGHT + GAP);
              const halfTop = (WIDTH * topShare) / 2;
              const halfBottom = (WIDTH * bottomShare) / 2;
              const mid = WIDTH / 2;

              return (
                <polygon
                  key={row.step.id}
                  points={[
                    `${mid - halfTop},${y}`,
                    `${mid + halfTop},${y}`,
                    `${mid + halfBottom},${y + HEIGHT}`,
                    `${mid - halfBottom},${y + HEIGHT}`,
                  ].join(" ")}
                  fill={fillFor(i)}
                  stroke={EDGE}
                  strokeWidth="1"
                  style={{ paintOrder: "stroke" }}
                />
              );
            })}
            {drawn.slice(0, -1).map((row, i) => (
              <rect
                key={`gap-${row.step.id}`}
                x="0"
                y={i * (HEIGHT + GAP) + HEIGHT}
                width={WIDTH}
                height={GAP}
                fill={SEPARATOR}
              />
            ))}
          </svg>
        )}

        {/* Where it is actually read. The shape is a picture of something
            already said in words, never the only place it is said. */}
        <ul className="min-w-0 flex-1">
          {drawn.map((row, i) => (
            <li
              key={row.step.id}
              data-funnel-step={row.step.id}
              className="flex items-baseline justify-between gap-3 border-b border-ink/8 last:border-0"
              style={{ height: HEIGHT + (i < drawn.length - 1 ? GAP : 0) }}
            >
              <span className="min-w-0">
                <span className="block font-num text-body font-medium text-ink">
                  {row.count.toLocaleString("en-GB")}
                </span>
                <span className="block truncate text-caption text-ink/55">
                  {row.step.name}
                  <span className="sr-only"> — {STEP_KINDS[row.step.stepType].label}</span>
                </span>
              </span>

              <span className="shrink-0 text-right font-num text-caption text-ink/55">
                {row.rate === null ? null : (
                  <span className="block">
                    {/* **Named, not bare.** "40%" under an order bump is
                        ambiguous in exactly the way this feature exists
                        to fix: out of the sales, or out of the step
                        above? The row says which. */}
                    {formatValue(row.rate, "percent")}
                    {row.rateOf ? (
                      <span className="text-ink/45"> of {row.rateOf.name}</span>
                    ) : null}
                  </span>
                )}
                {row.revenue === null ? null : (
                  <span className="block text-ink/70">
                    {formatValue(row.revenue, "currency", currency)}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      </div>

      {blank.length === 0 ? null : (
        // Said rather than silently dropped: a step with no figure is a
        // step somebody has not got to, and leaving it out of the
        // picture without saying so makes the funnel look shorter than
        // it is.
        <p className="mt-3 text-caption text-ink/55">
          Not filled in this month: {blank.map((row) => row.step.name).join(", ")}.
        </p>
      )}
    </div>
  );
}
