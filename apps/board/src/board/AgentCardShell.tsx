import { useAtomValue } from "@effect/atom-react";
import type { ReactNode } from "react";

import type { Ticket } from "../domain/ticket";
import { resolveAgentModelTag } from "../providers/modelTag";
import type { AgentView, RunState } from "../state/boardModel";
import { engineProvidersAtom } from "../state/server";
import { Tooltip } from "../ui/Tooltip";
import { ProviderGlyph } from "../usage/ProviderGlyph";
import { ReviewChanges } from "./ReviewChanges";

const CARD_HEIGHT = 62;

export const RUN_STATE_STYLE = {
  working: { label: "Working", chip: "bg-sky-500/15 text-sky-300", accent: "bg-sky-400" },
  waiting: { label: "Waiting", chip: "bg-amber-500/15 text-amber-300", accent: "bg-amber-400" },
  idle: { label: "Idle", chip: "bg-hover text-muted", accent: "bg-faint" },
  failed: { label: "Failed", chip: "bg-red-500/15 text-red-300", accent: "bg-red-400" },
  stopped: { label: "Stopped", chip: "bg-hover text-muted", accent: "bg-faint" },
} as const satisfies Record<RunState, { label: string; chip: string; accent: string }>;

/** The frame both agent cards share: role, where it runs, the state chip, and a second line. */
export function AgentCardShell({
  agent,
  ticket,
  selected,
  onOpen,
  label,
  chip,
  after,
  children,
}: {
  agent: AgentView;
  ticket: Ticket;
  selected: boolean;
  onOpen: () => void;
  label: string;
  chip: string;
  after?: ReactNode;
  children: ReactNode;
}) {
  const providers = useAtomValue(engineProvidersAtom);
  const tag = resolveAgentModelTag({ model: agent.model, driver: agent.driver, providers });
  const modelTooltip =
    tag === null ? null : tag.full === tag.slug ? tag.full : `${tag.full} (${tag.slug})`;
  return (
    <div className="relative" style={{ height: CARD_HEIGHT }}>
      <button
        type="button"
        data-testid="agent-card"
        data-agent={agent.id}
        data-source={agent.source}
        data-role={agent.role}
        data-model={tag?.slug}
        data-state={agent.runState}
        data-registered={agent.registered}
        data-outside-registry={agent.outsideRegistry}
        aria-label={`${agent.source === "cloud" ? "cloud " : ""}${agent.role} agent${tag ? `, ${tag.full}` : ""}, ${label.toLowerCase()}`}
        aria-pressed={selected}
        // A press that starts on a card is a click, not the start of a pan.
        onPointerDown={(event) => event.stopPropagation()}
        onClick={onOpen}
        className={`relative flex h-full w-full flex-col justify-center gap-1 rounded-md border bg-bg py-1.5 pr-2 pl-3 text-left hover:bg-hover ${selected ? "border-focus" : "border-line"}`}
      >
        <span
          className={`absolute inset-y-0 left-0 w-[3px] rounded-l-[5px] ${RUN_STATE_STYLE[agent.runState].accent}`}
          aria-hidden
        />
        <span className="flex min-w-0 items-center gap-1.5">
          <ProviderGlyph driver={agent.driver ?? ""} />
          {agent.registered ? (
            <span className="max-w-[45%] shrink-0 truncate rounded bg-hover px-1.5 text-[11px] leading-[18px] font-semibold text-fg">
              {agent.role}
            </span>
          ) : (
            <Tooltip
              text={`${agent.role} is not a role in the registry`}
              side="bottom"
              className="max-w-[45%] shrink-0"
            >
              <span className="min-w-0 truncate rounded border border-amber-400/50 px-1.5 text-[11px] leading-[16px] font-semibold text-amber-300">
                {agent.role}
              </span>
            </Tooltip>
          )}
          {tag !== null && modelTooltip !== null && (
            <Tooltip text={modelTooltip} side="bottom" className="min-w-0 max-w-[112px]">
              <span
                data-testid="agent-model-tag"
                data-model={tag.slug}
                className="min-w-0 truncate rounded border border-line/70 bg-panel px-1 text-[10px] leading-4 font-medium text-muted"
              >
                {tag.short}
              </span>
            </Tooltip>
          )}
          {agent.source === "cloud" && (
            <span className="shrink-0 text-[10px] text-faint">Cloud</span>
          )}
          {agent.round !== null && (
            <span className="shrink-0 text-[10px] text-faint">r{agent.round}</span>
          )}
          <span className="flex-1" />
          <span className={`shrink-0 rounded px-1.5 text-[10px] leading-4 font-medium ${chip}`}>
            {label}
          </span>
        </span>
        <span className="min-w-0 pr-6">{children}</span>
      </button>
      <span className="absolute right-1.5 bottom-1.5">
        <ReviewChanges
          ticket={ticket}
          className="grid size-5 place-items-center rounded text-faint hover:bg-hover hover:text-fg"
        />
      </span>
      {after}
    </div>
  );
}
