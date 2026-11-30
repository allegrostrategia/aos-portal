import Link from "next/link";

import { buttonClasses } from "@/components/ui/button";
import { reportHref, type ReportContext } from "@/lib/reporting/context";

/**
 * "Previewing as Lemon Studio. This is what they see."
 *
 * Nina's ask of 30 November. Two jobs, and the second is the one that
 * makes it worth a component: it has to be impossible to mistake for part
 * of the report. So it is charcoal — the one surface in the brand that is
 * neither cream nor the reporting tool's pale ground — and it sits above
 * the header rather than inside it.
 *
 * **In the document flow, not fixed.** Copied from `DeploymentBanner` and
 * for its reason: a fixed bar and the installed iOS viewport took four
 * attempts to agree, and a second one would be a fifth. Pushing the page
 * down by a line is the correct amount of rude.
 *
 * `print:hidden` and `no-print`, because a PDF of a preview is a PDF of
 * the report — the banner is chrome, and the whole point of previewing
 * the PDF is to see the document the client gets.
 *
 * Nothing here is interactive beyond two links, so there is no client
 * bundle. The way out is a link to this same page without the parameter,
 * which means it cannot get out of step with where she is.
 */
export function PreviewBanner({
  ctx,
  path,
  /** Omitted on the PDF, which is already the PDF. */
  showPdf = true,
  /** The PDF page's `<main>` has its own gutter to break out of. */
  className = "",
}: {
  ctx: ReportContext;
  /** The route she is on, so "exit" leaves her where she was. */
  path: string;
  showPdf?: boolean;
  className?: string;
}) {
  if (!ctx.previewAs) return null;

  return (
    <div
      role="status"
      data-preview-banner={ctx.workspace.id}
      className={`no-print w-full min-w-0 shrink-0 bg-charcoal px-4 py-3 text-cream print:hidden sm:px-6 ${className}`}
      style={{ paddingTop: "calc(env(safe-area-inset-top, 0px) + 0.75rem)" }}
    >
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <p className="text-small">
            Previewing as{" "}
            <strong className="font-medium">{ctx.previewAs.name}</strong>. This is what
            they see.
          </p>
          {ctx.previewAs.note ? (
            // Only a self-serve client has one, and it is the difference
            // between a preview and a misrepresentation — see
            // `previewNote` for why.
            <p className="mt-1 text-caption text-cream/75">{ctx.previewAs.note}</p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          {showPdf ? (
            <Link
              href={reportHref("/reporting/print", ctx)}
              className="text-small text-cream underline underline-offset-4 transition hover:text-white"
            >
              The PDF they get
            </Link>
          ) : null}
          {/* **`preview: false` and not a bare path.** The month and the
              business have to survive the way out, or exiting a preview
              of October lands her on a different month than the one she
              was reading. */}
          <Link
            href={reportHref(path, ctx, { preview: false })}
            className={buttonClasses("primary", "sm")}
          >
            Exit preview
          </Link>
        </div>
      </div>
    </div>
  );
}
