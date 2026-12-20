import { cardViews } from "@agent-board/app/domain/forYou";
import { roleContext } from "@agent-board/app/orchestrator/boardRoles";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useContext, useMemo } from "react";

import type { BoardChoice } from "../board/files";
import { engineProvidersAtom, environmentSnapshot } from "../connection/engine";
import { applyBoardSettingFromPhone } from "../settings/roles/writeRoles";
import { forYouEngine } from "../state/threads";
import { boardSent, type ForYouTarget, forYouSentAtom, sentWritesAtom } from "./actions";
import { shownForYouAtom } from "./forYouAtoms";

/** The shown board's For you cards with their states, and where an answer to one goes. */
export function useForYouViews(choice: BoardChoice) {
  const registry = useContext(RegistryContext);
  const list = useAtomValue(shownForYouAtom);
  const sent = useAtomValue(forYouSentAtom);
  const writes = useAtomValue(sentWritesAtom);
  const providers = useAtomValue(engineProvidersAtom);
  const threads = useAtomValue(environmentSnapshot(choice.project.environmentId))?.threads;
  const views = useMemo(
    () =>
      list === null ? [] : cardViews(list.cards, boardSent(sent, writes, choice.key, list.cards)),
    [list, sent, writes, choice.key],
  );
  const orchestratorThreadId = choice.listed.ok ? choice.listed.board.orchestratorThreadId : null;
  const target = useMemo((): ForYouTarget => {
    const baseEngine = forYouEngine(registry, choice.project.environmentId, orchestratorThreadId);
    const context = roleContext(providers, threads, orchestratorThreadId);
    return {
      registry,
      engine: {
        ...baseEngine,
        applyBoardSetting: (itemId, write) =>
          applyBoardSettingFromPhone(
            registry,
            { project: choice.project, folder: choice.listed.folder },
            itemId,
            write,
            context,
            providers,
          ),
      },
      environmentId: choice.project.environmentId,
      boardKey: choice.key,
      projectId: choice.project.id,
    };
  }, [registry, choice, orchestratorThreadId, providers, threads]);
  return { views, target, problems: list?.problems.length ?? 0 };
}
