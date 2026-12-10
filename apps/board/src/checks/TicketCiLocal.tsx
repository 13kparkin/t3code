import { useArtifacts } from "../artifacts/ArtifactsContext";
import { evidenceFile } from "../domain/artifact";
import { CI_LOCAL_FILE, localCiState } from "../domain/readiness";
import type { TicketView } from "../state/boardModel";
import { useCiLocal } from "../state/prStatus";

/** With no pull request, the ticket's `ci-local.txt` judged on the commit it ran on. */
export function TicketCiLocal({ view }: { view: TicketView }) {
  const { groups } = useArtifacts();
  const file = evidenceFile(groups.byTicket.get(view.ticket.key), CI_LOCAL_FILE);
  const ciLocal = useCiLocal(file, view.ticket.headSha ?? null) ?? null;
  if (ciLocal === null) return <p className="text-faint">No pull request yet</p>;
  if (ciLocal.kind === "unreadable") return <p className="text-red-300">{ciLocal.reason}</p>;
  const failure = localCiState(ciLocal, ciLocal.headSha);
  return failure === null ? (
    <p className="text-emerald-300">ci-local.txt passed on {ciLocal.headSha.slice(0, 7)}</p>
  ) : (
    <p className="text-red-300">{failure}</p>
  );
}
