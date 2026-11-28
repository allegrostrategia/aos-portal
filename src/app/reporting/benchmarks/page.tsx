import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { ReportShell } from "@/components/reporting/report-shell";
import { BenchmarksForm } from "@/components/reporting/benchmarks-form";
import { Card, SectionTitle } from "@/components/ui/card";
import { STAGE_3 } from "@/lib/reporting/categories";
import { reportHref, resolveReportContext } from "@/lib/reporting/context";
import { formatValue } from "@/lib/reporting/format";
import { getBenchmarks, getMetrics } from "@/lib/reporting/queries";
import { createClient } from "@/lib/supabase/server";
import { shownMetrics } from "@/lib/reporting/shown";

export const metadata: Metadata = {
  title: "Benchmarks — aOS",
};

/**
 * The benchmark round trip (§7).
 *
 * Three setup answers make a prompt; somebody asks it; the reply is
 * pasted back. **aOS never produces a benchmark itself** — CLAUDE.md
 * rule 2 in its sharpest form, because a made-up industry average would
 * be drawn as a traffic light and read as fact.
 */
export default async function BenchmarksPage({
  searchParams,
}: PageProps<"/reporting/benchmarks">) {
  // Stage 3, so no route until the flag moves — §13's one-route rule
  // applies to a page nobody should reach yet as much as to a tab.
  if (!STAGE_3) notFound();

  const search = await searchParams;
  const ctx = await resolveReportContext({
    workspace: typeof search.workspace === "string" ? search.workspace : undefined,
    month: typeof search.month === "string" ? search.month : undefined,
  });

  if (!ctx.canEdit) redirect(reportHref("/reporting", ctx));

  const supabase = await createClient();
  const [metrics, benchmarks, { data: setup }] = await Promise.all([
    getMetrics(),
    getBenchmarks(ctx.workspace.id),
    supabase
      .from("report_workspaces")
      .select("benchmarks_set_at, benchmarks_unmatched")
      .eq("id", ctx.workspace.id)
      .maybeSingle<{ benchmarks_set_at: string | null; benchmarks_unmatched: string[] }>(),
  ]);

  const { benchmark_business_description: what, benchmark_main_offers: offers, benchmark_country: country } =
    ctx.workspace;

  /**
   * **Only the sections this client gets** (27 November).
   *
   * Both halves of this screen read it: the prompt asked an AI outside
   * the app for typical figures across every category, including the
   * ones turned off, and "what is stored" then listed the answers for
   * sections that appear nowhere in the report. A benchmark for a
   * hidden section is a number nothing can ever be compared against.
   *
   * A benchmark already stored for one is kept, like every other
   * figure here — it simply stops being listed, and comes back with its
   * section.
   */
  const asked = shownMetrics(metrics, ctx.workspace);

  const prompt =
    what && offers && country
      ? [
          `I run ${what} in ${country}. My main offers are ${offers}.`,
          "",
          "What are typical industry benchmarks for a business like mine, for each of these?",
          "Please answer as one line per figure, with a single number each.",
          "",
          ...asked
            .filter((m) => m.good_direction !== "none" && m.entity_type === null)
            .map((m) => `${m.label}:`),
        ].join("\n")
      : null;

  const set = asked
    .filter((m) => benchmarks.has(m.key))
    .map((m) => ({ metric: m, value: benchmarks.get(m.key) as number }));

  return (
    <ReportShell
      ctx={ctx}
      active="overview"
      path="/reporting/benchmarks"
      title="Benchmarks"
      tagline={`WHAT TYPICAL LOOKS LIKE · ${ctx.workspace.business_name}`}
    >
      <BenchmarksForm
        workspaceId={ctx.workspace.id}
        prompt={prompt}
        setAt={setup?.benchmarks_set_at ?? null}
        unmatched={setup?.benchmarks_unmatched ?? []}
      />

      {set.length > 0 ? (
        <Card className="mt-6">
          <SectionTitle aside={`${set.length} set`}>What is stored</SectionTitle>
          <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
            {set.map(({ metric, value }) => (
              <div key={metric.key} className="flex items-baseline justify-between gap-3">
                <dt className="text-small text-ink/70">{metric.label}</dt>
                <dd className="font-num text-body text-ink">
                  {formatValue(value, metric.unit, ctx.workspace.currency)}
                </dd>
              </div>
            ))}
          </dl>
        </Card>
      ) : null}
    </ReportShell>
  );
}
