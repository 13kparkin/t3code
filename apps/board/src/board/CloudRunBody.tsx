import { useAtomValue } from "@effect/atom-react";
import { ExternalLink } from "lucide-react";

import { useArtifacts } from "../artifacts/ArtifactsContext";
import { openInBrowser } from "../browser/browserTabs";
import { ago } from "../domain/ago";
import { claudeUrl, cloudStatus } from "../domain/cloudRun";
import type { CloudAgentView } from "../state/boardModel";
import { clockAtom } from "../state/prStatus";
import { ArtifactCards } from "./ArtifactCards";
import { FileNoteBody } from "./FileNoteBody";

const NOTES = ["brief.md", "progress.md", "report.md"];

/** A cloud run's thread details: the files the orchestrator copies back, each with its age, and the link to the live session. */
export function CloudRunBody({ agent }: { agent: CloudAgentView }) {
  const now = useAtomValue(clockAtom);
  const { groups } = useArtifacts();
  const { run } = agent;
  const status = cloudStatus(run, now, agent.orchestratorDown);
  const dir = `artifacts/${run.ticket}/cloud/${run.id}`;
  const files = (groups.byTicket.get(run.ticket) ?? []).filter(
    (artifact) =>
      artifact.path.startsWith(`${dir}/`) && !NOTES.includes(artifact.path.slice(dir.length + 1)),
  );
  const session = run.state === "blocked" || run.state === "starting" ? undefined : run.session;
  const finishedAt = run.state === "done" || run.state === "failed" ? run.finishedAt : undefined;
  const sections = [
    { title: "Asked", file: "brief.md", age: `sent ${ago(run.startedAt, now)}` },
    {
      title: "Progress",
      file: "progress.md",
      age: run.state === "running" ? `last push ${ago(run.activeAt, now)}` : null,
    },
    {
      title: "Result",
      file: "report.md",
      age: finishedAt === undefined ? null : `finished ${ago(finishedAt, now)}`,
    },
  ];
  return (
    <div data-testid="cloud-run" className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
      <p className="text-[11px] text-muted">
        A cloud run. This is a copy from the orchestrator's check {ago(run.checkedAt, now)}, not a
        live view.
      </p>
      <p
        data-testid="cloud-status"
        className={`mt-1 text-[11px] ${status.unknown ? "text-amber-300" : "text-fg"}`}
      >
        {status.word} · {status.line}
      </p>
      {run.branch !== undefined && (
        <p className="truncate font-mono text-[10px] text-faint">{run.branch}</p>
      )}
      {session !== undefined && (
        <button
          type="button"
          data-testid="open-in-claude"
          onClick={() => openInBrowser(claudeUrl(session))}
          className="mt-2 inline-flex items-center gap-1 rounded border border-line px-2 text-[11px] leading-5 text-fg hover:bg-hover"
        >
          <ExternalLink className="size-3" aria-hidden />
          Open in Claude
        </button>
      )}
      {sections.map(({ title, file, age }) => (
        <section key={file} className="mt-3">
          <h4 className="text-[11px] font-semibold text-muted">
            {title}
            {age !== null && <span className="ml-1.5 font-normal text-faint">{age}</span>}
          </h4>
          <FileNoteBody path={`${dir}/${file}`} missing="Not copied back yet." />
        </section>
      ))}
      {run.checkIns !== undefined && run.checkIns.length > 0 && (
        <section data-testid="cloud-check-ins" className="mt-3">
          <h4 className="text-[11px] font-semibold text-muted">Check-ins</h4>
          <ul className="flex flex-col gap-1">
            {run.checkIns.toReversed().map((checkIn) => (
              <li key={checkIn.at} className="text-[11px] break-words text-fg">
                <span className="text-faint">{ago(checkIn.at, now)}</span> {checkIn.note}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="mt-3">
        <h4 className="text-[11px] font-semibold text-muted">
          Files
          <span className="ml-1.5 font-normal text-faint">copied {ago(run.checkedAt, now)}</span>
        </h4>
        {files.length === 0 ? (
          <p className="text-[11px] text-faint">None yet.</p>
        ) : (
          <ArtifactCards artifacts={files} />
        )}
      </section>
    </div>
  );
}
