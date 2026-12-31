import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  resolveProviderSkillsForCwd,
  resolveProviderSlashCommandsForCwd,
} from "@t3tools/client-runtime/providerSkills";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { ServerProvider } from "@t3tools/contracts/server";
import { type RefObject, useMemo, useState } from "react";
import { flushSync } from "react-dom";

import { mergeSkills } from "./agentSkills";
import { useTriggerLookup, useWorkspaceSnapshot } from "./composerSources";
import { agentSkillsAtom } from "./skills";
import {
  detectSlashTrigger,
  itemsForTrigger,
  replaceTrigger,
  type SlashAction,
  type SlashItem,
  type SlashTrigger,
  slashMessage,
} from "./slash";
import { MARK_SLASH } from "./SlashMenu";

/** Owns the slash/skill/file/PR trigger menu state and ranking inside Composer. */
export function useComposerSlash(input: {
  readonly project: EnvironmentProject;
  readonly provider: ServerProvider | undefined;
  readonly draft: string;
  readonly cursor: number;
  readonly closedFor: string | null;
  readonly setClosedFor: (value: string | null) => void;
  readonly canFresh: boolean;
  readonly setDraft: (value: string) => void;
  readonly setCursor: (at: number) => void;
  readonly onAction: (action: SlashAction) => void;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const {
    project,
    provider,
    draft,
    cursor,
    closedFor,
    setClosedFor,
    canFresh,
    setDraft,
    setCursor,
    onAction,
    textareaRef,
  } = input;
  const { environmentId, workspaceRoot: cwd } = project;
  const [active, setActive] = useState(0);
  const { refresh } = useWorkspaceSnapshot(environmentId, provider?.instanceId, cwd);
  const agentSkills = useAtomValue(agentSkillsAtom(cwd));
  const refreshAgentSkills = useAtomRefresh(agentSkillsAtom(cwd));
  const trigger = useMemo(() => detectSlashTrigger(draft, cursor), [draft, cursor]);
  const open = trigger !== null && closedFor !== draft;
  const restIsBlank = draft.slice(cursor).trim() === "";
  const found = useTriggerLookup(project, open ? trigger : null);
  const ranked = useMemo(
    () =>
      open && provider !== undefined
        ? itemsForTrigger({
            trigger,
            restIsBlank,
            commands: resolveProviderSlashCommandsForCwd(provider, cwd),
            skills: mergeSkills(resolveProviderSkillsForCwd(provider, cwd), agentSkills),
            canClear: canFresh,
            driver: provider.driver,
            files: found.files,
            pullRequests: found.pullRequests,
          })
        : [],
    [
      open,
      trigger,
      restIsBlank,
      provider,
      cwd,
      canFresh,
      found.files,
      found.pullRequests,
      agentSkills,
    ],
  );
  const highlighted = Math.min(active, Math.max(ranked.length - 1, 0));
  const highlightedItem = open ? ranked[highlighted] : undefined;

  const edit = (value: string, at: number) => {
    const next = open ? null : detectSlashTrigger(value, at);
    if (MARK_SLASH && next !== null) performance.mark("board:slash-open");
    if (next?.kind === "command" || next?.kind === "skill") {
      refresh();
      refreshAgentSkills();
    }
    setActive(0);
    setClosedFor(null);
    setDraft(value);
    setCursor(at);
  };

  const runAction = (action: SlashAction, at: SlashTrigger) => {
    const next = replaceTrigger(draft, at, "");
    setDraft(next.text);
    setCursor(next.cursor);
    onAction(action);
  };

  const pick = (item: SlashItem) => {
    if (trigger === null) return;
    if (item.action !== null) {
      runAction(item.action, trigger);
      return;
    }
    const next = replaceTrigger(draft, trigger, `${slashMessage(item, "")} `);
    setActive(0);
    flushSync(() => setDraft(next.text));
    textareaRef.current?.setSelectionRange(next.cursor, next.cursor);
    setCursor(next.cursor);
  };

  return {
    trigger,
    open,
    found,
    ranked,
    highlighted,
    highlightedItem,
    setActive,
    edit,
    pick,
  };
}
