import { financialsCsv } from "@/lib/reporting/financials-csv";
import { getExpenseLedger } from "@/lib/reporting/expense-queries";
import { getSalesLedger } from "@/lib/reporting/sales-queries";
import { getPublishedMonths } from "@/lib/reporting/queries";
import { resolveReportContext } from "@/lib/reporting/context";
import { categoryShown } from "@/lib/reporting/shown";

/**
 * The one export in the product (§11), as a file.
 *
 * **Anyone who can open the workspace can have it** (Nina, through Dom,
 * 13 November: "it'd be good for them to be able to export that as a
 * CSV"). It is their own money; §11's rule was about the tool not being
 * a data source, and this is the one thing it was lifted for.
 *
 * **The month rule is the report's, and it is RLS's to keep.** Every
 * read here goes through the member's own session, so a retainer client
 * gets their published months and a draft one is simply not in the
 * rows — the same walk the screens make, with the same answer. There is
 * no second filter here on purpose: a second one could disagree.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const ctx = await resolveReportContext({
    workspace: url.searchParams.get("workspace") ?? undefined,
    month: url.searchParams.get("month") ?? undefined,
    preview: url.searchParams.get("preview") ?? undefined,
  });

  // **Not a section they do not have** (27 November). The link to this
  // lives on the Financials screens, which already refuse a hidden
  // section — but a URL is a URL, and this one would have handed over a
  // year of revenue and costs for a client whose report has no
  // Financials in it. Nothing is deleted, so the figures are there to
  // serve; that is exactly why this has to ask.
  if (!categoryShown(ctx.workspace, "financials")) {
    return new Response("Not found", { status: 404 });
  }

  const [ledger, expenses] = await Promise.all([
    getSalesLedger(ctx.workspace.id),
    getExpenseLedger(ctx.workspace.id),
  ]);

  /**
   * **The only part of a preview that this file has to do itself.**
   *
   * Everywhere else, "as the client sees it" falls out of `canEdit`
   * being false — but this route reads the ledger, and the ledger's own
   * policies gate `report_sales` and `report_expenses` on
   * `report_can_read_month`. So a client's download holds their
   * published months and Nina's holds every month, and a preview that
   * handed her the draft ones would be a preview of a file that does
   * not exist. The rows themselves are not month-gated — a row is a
   * client or an offer, not a month — so they stay.
   *
   * Only in preview, and only on a retainer: a self-serve client reads
   * every month of their own, so there is nothing to narrow.
   */
  const asClient =
    ctx.previewAs !== null && ctx.workspace.kind === "retainer"
      ? new Set(await getPublishedMonths(ctx.workspace.id))
      : null;
  const theirs = <T extends { month: string }>(cells: T[]): T[] =>
    asClient ? cells.filter((cell) => asClient.has(cell.month)) : cells;

  const year = ctx.month.month.slice(0, 4);
  const csv = financialsCsv({
    businessName: ctx.workspace.business_name,
    year,
    rows: ledger.rows,
    actuals: theirs(ledger.actuals),
    forecasts: theirs(ledger.forecasts),
    categories: expenses.categories,
    expenses: theirs(expenses.expenses),
  });

  // The name is what it will be called in somebody's downloads folder a
  // year from now, so it says whose and which year.
  const file = `${ctx.workspace.business_name} financials ${year}.csv`.replace(/[^\w .-]/g, "");

  // **A byte-order mark, deliberately.** Excel reads a plain UTF-8 CSV
  // as Latin-1 and turns every pound sign into Â£, which is the first
  // thing anybody would notice and the last thing they would guess at.
  return new Response(`\uFEFF${csv}`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${file}"`,
      "cache-control": "no-store",
    },
  });
}
