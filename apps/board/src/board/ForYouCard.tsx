import { Check, Maximize2 } from "lucide-react";
import { useCallback, useRef, useState } from "react";

import { ChatMarkdown } from "../chat/Markdown";
import {
  CARD_STATE,
  cardKindLabel,
  cardTitle,
  type CardState,
  type CardView,
  describeRoleTarget,
  sentLine,
} from "../domain/forYou";
import { describeSettingChange, settingTrustTier } from "../domain/settingChange";
import { describeTrackerWrite } from "../issues/issueLinks";
import { answerItem, type ForYouTarget } from "../foryou/actions";
import { deleteReviewTemplate, saveReviewTemplateMutation, setTicketSkill } from "../state/reviews";
import { Tooltip } from "../ui/Tooltip";
import { ApprovalBody } from "./ApprovalBody";
import { ItemActions } from "./ItemActions";
import { MergeApprovalConditions } from "./MergeApprovalConditions";
import { SecretBody } from "./SecretBody";
import { useRevealRef } from "./Viewport";

export interface CardContext {
  readonly target: ForYouTarget;
  readonly orchestratorThreadId: string | null;
  /** A toast or the sidebar sent the user here. */
  readonly focused: boolean;
}

/** One thing that needs the user: what it is, what to choose, and whether the choice went through. */
export function ForYouCard({
  view,
  context,
  onExpand,
  page = false,
}: {
  view: CardView;
  context: CardContext;
  /** Opens the card as a full-page tab. The page itself leaves it out. */
  onExpand?: () => void;
  /** Drawn as the body of its full page, which shows the title and state, so no card chrome. */
  page?: boolean;
}) {
  const { card, state, detail } = view;
  const { target, orchestratorThreadId, focused } = context;
  const [error, setError] = useState<string | null>(null);
  const previous = useRef<CardState | null>(null);

  // A ref callback runs after the commit that shows a new state, which is what the user waits on.
  // The resolved layout is its own element, so a card that loads resolved never marks.
  const markState = useCallback(
    (element: HTMLElement | null) => {
      const before = previous.current;
      if (element === null || before === state) return;
      previous.current = state;
      if (before === null || (state !== "sent" && state !== "resolved")) return;
      requestAnimationFrame(() =>
        performance.mark(state === "sent" ? "board:foryou-sent" : "board:foryou-resolved", {
          detail: { id: card.id },
        }),
      );
    },
    [state, card.id],
  );
  const revealRef = useRevealRef();
  const ref = useCallback(
    (element: HTMLElement | null) => {
      markState(element);
      if (focused) revealRef(element);
    },
    [markState, revealRef, focused],
  );

  const title = cardTitle(card);
  const label = cardKindLabel(card);
  const chip = CARD_STATE[state];
  const sent = state === "sent";

  if (state === "resolved") {
    return (
      <article
        ref={ref}
        data-testid="foryou-card"
        data-card-id={card.id}
        data-kind={card.origin === "file" ? card.item.kind : card.request.kind}
        data-state={state}
        aria-label={`${title}, resolved`}
        className="flex items-center gap-1.5 rounded-md border border-line bg-bg px-2 py-1.5"
      >
        <Check className="size-3.5 shrink-0 text-emerald-400" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-[12px] text-muted">{title}</span>
        {detail !== null && <span className="shrink-0 text-[11px] text-faint">{detail}</span>}
      </article>
    );
  }

  return (
    <article
      ref={ref}
      data-testid="foryou-card"
      data-card-id={card.id}
      data-kind={card.origin === "file" ? card.item.kind : card.request.kind}
      data-state={state}
      aria-label={`${title}, ${chip.label.toLowerCase()}`}
      className={
        page
          ? "flex flex-col gap-4"
          : `flex flex-col gap-2 rounded-lg border bg-panel p-2.5 shadow-panel ${focused ? "border-focus ring-1 ring-focus" : "border-line"}`
      }
    >
      {!page && (
        <header className="flex items-center gap-1.5">
          <span className="rounded bg-hover px-1.5 text-[10px] leading-4 font-semibold text-muted">
            {label}
          </span>
          <span className="flex-1" />
          <span
            data-testid="foryou-state"
            className={`rounded px-1.5 text-[10px] leading-4 font-medium ${chip.chip}`}
          >
            {chip.label}
          </span>
          {onExpand !== undefined && (
            <Tooltip text="Open as a tab" side="bottom" align="end">
              <button
                type="button"
                aria-label={`Open ${title} as a tab`}
                // A press here is a click, not the start of a pan.
                onPointerDown={(event) => event.stopPropagation()}
                onClick={onExpand}
                className="grid size-5 place-items-center rounded text-faint hover:bg-hover hover:text-fg"
              >
                <Maximize2 className="size-3" aria-hidden />
              </button>
            </Tooltip>
          )}
        </header>
      )}
      {!page && (
        <h4 className="text-[13px] leading-[18px] font-semibold break-words text-fg">{title}</h4>
      )}
      {card.origin === "file" ? (
        <>
          {card.item.kind !== "role_target" && card.item.body.trim() !== "" && (
            <div className={page ? "break-words" : "text-[12px] break-words text-muted"}>
              <ChatMarkdown text={card.item.body} trust="other" />
            </div>
          )}
          {card.item.kind === "merge_approval" && <MergeApprovalConditions item={card.item} />}
          {card.item.kind === "tracker_write" && (
            <pre
              data-testid="tracker-write"
              className="max-h-40 overflow-auto rounded-md border border-line bg-bg p-2 font-mono text-[11px] break-words whitespace-pre-wrap text-fg"
            >
              {describeTrackerWrite(card.item.write)}
            </pre>
          )}
          {card.item.kind === "setting_change" && (
            <pre
              data-testid="setting-change"
              className="max-h-40 overflow-auto rounded-md border border-line bg-bg p-2 font-mono text-[11px] break-words whitespace-pre-wrap text-fg"
            >
              {describeSettingChange(card.item.write)}
            </pre>
          )}
          {card.item.kind === "role_target" ? (
            <p data-testid="role-target" className="font-mono text-[11px] break-words text-fg">
              {describeRoleTarget(card.item.write)}
            </p>
          ) : card.item.kind === "setting_change" &&
            settingTrustTier(card.item.write) !== "approve" ? null : (
            <ItemActions
              item={card.item}
              sent={sent}
              send={(answer) => {
                setError(null);
                const enrichedTarget: ForYouTarget = {
                  ...target,
                  ...(target.onTicketSkill === undefined
                    ? {
                        onTicketSkill: (next) => setTicketSkill(target.registry, next),
                      }
                    : {}),
                  ...(target.onReviewTemplateSave === undefined
                    ? {
                        onReviewTemplateSave: (input, knownSkills) =>
                          saveReviewTemplateMutation(target.registry, input, { knownSkills }),
                      }
                    : {}),
                  ...(target.onReviewTemplateDelete === undefined
                    ? {
                        onReviewTemplateDelete: (name) =>
                          deleteReviewTemplate(target.registry, name),
                      }
                    : {}),
                };
                void answerItem(enrichedTarget, orchestratorThreadId, card, answer).then(setError);
              }}
            />
          )}
        </>
      ) : card.request.kind === "approval" ? (
        <ApprovalBody
          target={target}
          card={card}
          request={card.request}
          sent={sent}
          onError={setError}
        />
      ) : (
        <SecretBody
          target={target}
          card={card}
          request={card.request}
          sent={sent}
          onError={setError}
        />
      )}
      {sent && (
        <p data-testid="foryou-sent" className="text-[11px] text-sky-300">
          {sentLine(card, detail)}
        </p>
      )}
      {state === "held" && detail !== null && <p className="text-[11px] text-muted">{detail}</p>}
      {error !== null && (
        <p role="alert" className="text-[11px] break-words text-red-400">
          {error}
        </p>
      )}
    </article>
  );
}
