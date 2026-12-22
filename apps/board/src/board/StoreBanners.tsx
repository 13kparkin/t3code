import { TriangleAlert } from "lucide-react";

import type { ForYouProblem } from "../domain/forYou";
import type { OversizeFile } from "../domain/storeRead";
import type { TicketsIssue } from "../domain/ticket";

export function StoreBanners({
  issue,
  forYouProblems,
  oversize,
}: {
  issue: TicketsIssue | null;
  forYouProblems: ReadonlyArray<ForYouProblem>;
  oversize: ReadonlyArray<OversizeFile & { readonly notice: string }>;
}) {
  return (
    <>
      {issue !== null && (
        <div
          role="alert"
          data-testid="tickets-banner"
          className="flex items-start gap-2 rounded-lg border border-red-400/40 bg-panel px-3 py-2 text-red-300 shadow-panel"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div className="min-w-0">
            <p className="font-semibold">
              tickets.json has a bad {issue.fields.length === 1 ? "field" : "fields"}
              {issue.fields.length > 0 ? `: ${issue.fields.join(", ")}` : ""}. Showing the last
              valid layout.
            </p>
            <p className="text-[11px] break-words text-red-300/80">{issue.message}</p>
          </div>
        </div>
      )}
      {forYouProblems.length > 0 && (
        <div
          role="alert"
          data-testid="foryou-banner"
          className="flex items-start gap-2 rounded-lg border border-red-400/40 bg-panel px-3 py-2 text-red-300 shadow-panel"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div className="min-w-0">
            <p className="font-semibold">
              foryou.jsonl has a bad {forYouProblems.length === 1 ? "line" : "lines"}:{" "}
              {forYouProblems.map((problem) => problem.line).join(", ")}. The other cards still
              show.
            </p>
            {forYouProblems.map((problem) => (
              <p key={problem.line} className="text-[11px] break-words text-red-300/80">
                Line {problem.line}: {problem.message}
              </p>
            ))}
          </div>
        </div>
      )}
      {oversize.map((file) => (
        <div
          key={file.name}
          role="alert"
          data-testid="store-size-banner"
          className="flex items-start gap-2 rounded-lg border border-red-400/40 bg-panel px-3 py-2 text-red-300 shadow-panel"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p className="min-w-0 font-semibold break-words">{file.notice}</p>
        </div>
      ))}
    </>
  );
}
