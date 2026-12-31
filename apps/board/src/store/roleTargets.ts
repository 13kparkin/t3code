import type { Board } from "../domain/board";
import { decodeForYou, describeRoleTarget, type RoleTargetWrite } from "../domain/forYou";
import { type RoleContext, roleTargetProblem } from "../orchestrator/roles";
import { type ProjectFiles, loadBoard, resolveRoleRequest } from "./boardFiles";

/** The `role_target` items in `foryou.jsonl` text with no result in `roleRequests` yet, oldest first, so the newest is applied last. */
export const openRoleTargets = (
  text: string | null,
  roleRequests: Readonly<Record<string, string>> | undefined,
) =>
  [...decodeForYou(text ?? "").items.values()]
    .flatMap((item) =>
      item.kind === "role_target" &&
      item.status === "open" &&
      !Object.hasOwn(roleRequests ?? {}, item.id)
        ? [item]
        : [],
    )
    .toSorted((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));

/**
 * Applies each open `role_target` item and records its result in `board.json`, which the app owns,
 * so a rerun changes nothing. An item stays open for a later run while the instance it targets can
 * start but has not reported its models. `forYou` is the poll's `foryou.jsonl` text; a `held` board that already resolves every item
 * skips the `board.json` read. Resolves to whether any item was resolved.
 */
export async function applyRoleTargetRequests(
  files: ProjectFiles,
  cwd: string,
  folder: string,
  context: RoleContext,
  forYou: string | null,
  held: Board | null,
): Promise<boolean> {
  if (context.instances.every((instance) => instance.offered.length === 0)) return false;
  if (held !== null && openRoleTargets(forYou, held.roleRequests).length === 0) return false;
  const { board, hasWarnings } = await loadBoard(files, cwd, folder);
  if (hasWarnings) return false;
  const loading = ({ instanceId, model }: RoleTargetWrite) => {
    const instance = context.instances.find(
      (entry) => entry.instanceId === (instanceId ?? context.boardInstanceId),
    );
    // A signed-out or unavailable instance never loads models, so its item is checked now.
    return (
      model !== null &&
      instance?.offered.length === 0 &&
      instance.signIn !== "signed-out" &&
      instance.unavailable === null
    );
  };
  const requests = openRoleTargets(forYou, board.roleRequests).filter(
    ({ write }) => !loading(write),
  );
  const warning = ({ instanceId }: RoleTargetWrite) =>
    instanceId === undefined || context.drivers[instanceId] === "claudeAgent"
      ? ""
      : ". This agent runs tracker and Linear writes without asking";
  for (const { id, write } of requests) {
    const { role, instanceId, model, effort } = write;
    const target =
      model === null
        ? null
        : {
            ...(instanceId === undefined ? {} : { instanceId }),
            model,
            ...(effort === undefined ? {} : { effort }),
          };
    const problem = roleTargetProblem(role, target, context);
    await resolveRoleRequest(
      files,
      cwd,
      folder,
      id,
      problem === null
        ? `Applied: ${describeRoleTarget(write)}${warning(write)}`
        : `Rejected: ${problem}`,
      problem === null ? { role, target } : null,
    );
  }
  return requests.length > 0;
}
