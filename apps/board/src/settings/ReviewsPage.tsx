import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useContext, useState } from "react";

import {
  isReviewTemplateOff,
  pickTemplate,
  REVIEW_TEMPLATE_OFF,
  REVIEW_TEMPLATE_OFF_LABEL,
  type ReviewTemplate,
  SHIPPED_TEMPLATES,
  SYSTEM_TEMPLATE,
  templateChecks,
} from "../domain/reviewTemplate";
import {
  deleteReviewTemplate,
  reviewTemplatesAtom,
  saveReviewTemplateMutation,
  setBoardReviewTemplate,
} from "../state/reviews";
import { activeBoardsAtom } from "../state/roleTargets";
import { buttonClass } from "./controls/buttonClass";
import { Select } from "./controls/Select";
import { SettingsRow } from "./SettingsRow";
import { SettingsSection } from "./SettingsSection";
import { TemplateEditor } from "./TemplateEditor";
import { TicketSkillSection } from "./TicketSkillSection";

const summary = (template: ReviewTemplate) =>
  `Author checks: ${template.authorChecks.join(", ") || "none"}. Lanes: ${template.lanes.map((lane) => lane.skill).join(", ") || "none"}. Quality checks: ${templateChecks(template).join(", ") || "none"}.`;

/** The review templates: the system ones, custom ones, and per-board picks (including Off). */
export function ReviewsPage() {
  const registry = useContext(RegistryContext);
  const custom = useAtomValue(reviewTemplatesAtom);
  const activeBoards = useAtomValue(activeBoardsAtom);
  const [editing, setEditing] = useState<{
    readonly start: ReviewTemplate | null;
    readonly inPlace: boolean;
  } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [boardProblem, setBoardProblem] = useState<string | null>(null);
  const replaces = editing?.inPlace ? (editing.start?.name ?? null) : null;
  const save = (template: ReviewTemplate) => {
    const unchanged = JSON.stringify(template) === JSON.stringify(editing?.start);
    setEditing(null);
    // Each notice is a paid orchestrator turn, so a save that changes nothing sends none.
    if (replaces !== null && unchanged) return;
    setProblem(null);
    void saveReviewTemplateMutation(
      registry,
      { replaces, template },
      { allowUnknownChecks: true },
    ).then(setProblem);
  };

  const boardOptions = [
    { value: REVIEW_TEMPLATE_OFF, title: REVIEW_TEMPLATE_OFF_LABEL },
    ...SHIPPED_TEMPLATES.map((template) => ({ value: template.name, title: template.name })),
    ...custom.map((template) => ({ value: template.name, title: template.name })),
  ];

  return (
    <div className="flex flex-col gap-6">
      <SettingsSection
        title="Review templates"
        note="Every ticket runs its board's template with the review-loop skill's rules: a finding bar, fix rounds, and a question to you after two fix rounds with findings left."
      >
        {[...SHIPPED_TEMPLATES, ...custom].map((template) => (
          <SettingsRow
            key={template.name}
            title={template.name}
            description={summary(template)}
            control={
              <span className="flex items-center gap-2">
                {SHIPPED_TEMPLATES.includes(template) && (
                  <span className="text-xs text-faint">System</span>
                )}
                {!SHIPPED_TEMPLATES.includes(template) && (
                  <button
                    type="button"
                    aria-label={`Edit ${template.name}`}
                    onClick={() => setEditing({ start: template, inPlace: true })}
                    className={buttonClass}
                  >
                    Edit
                  </button>
                )}
                <button
                  type="button"
                  aria-label={`Duplicate ${template.name}`}
                  onClick={() => setEditing({ start: template, inPlace: false })}
                  className={buttonClass}
                >
                  Duplicate
                </button>
                {!SHIPPED_TEMPLATES.includes(template) && (
                  <button
                    type="button"
                    aria-label={`Delete ${template.name}`}
                    onClick={() => {
                      setProblem(null);
                      void deleteReviewTemplate(registry, template.name).then(setProblem);
                    }}
                    className={buttonClass}
                  >
                    Delete
                  </button>
                )}
              </span>
            }
          />
        ))}
        {editing === null ? (
          <div className="px-3 py-2.5">
            <button
              type="button"
              onClick={() => setEditing({ start: null, inPlace: false })}
              className={buttonClass}
            >
              New template
            </button>
          </div>
        ) : (
          <TemplateEditor
            key={`${editing.start?.name ?? ""}:${editing.inPlace}`}
            start={editing.start}
            inPlace={editing.inPlace}
            custom={custom}
            onSave={save}
            onCancel={() => setEditing(null)}
          />
        )}
        {problem !== null && (
          <p role="alert" className="px-3 py-2 text-xs text-red-400">
            {problem}
          </p>
        )}
      </SettingsSection>

      <SettingsSection
        title="Boards"
        note="Pick a review template per board or turn review templates Off."
      >
        {activeBoards.length === 0 ? (
          <SettingsRow
            title="No active boards"
            description="Create a board in a project to configure its review template."
            control={null}
          />
        ) : (
          activeBoards.map(({ project, listed }) => {
            const currentValue = isReviewTemplateOff(listed.board.reviewTemplate)
              ? REVIEW_TEMPLATE_OFF
              : (pickTemplate(listed.board.reviewTemplate, custom)?.name ?? SYSTEM_TEMPLATE.name);
            return (
              <SettingsRow
                key={`${project.id}/${listed.folder}`}
                title={`${project.title} / ${listed.board.name}`}
                description={
                  currentValue === REVIEW_TEMPLATE_OFF
                    ? "Review templates are off for this board."
                    : `Running ${currentValue}.`
                }
                control={
                  <Select
                    label={`Review template for ${project.title} / ${listed.board.name}`}
                    value={currentValue}
                    options={boardOptions}
                    onChange={(value) => {
                      setBoardProblem(null);
                      const nextName =
                        value === SYSTEM_TEMPLATE.name
                          ? undefined
                          : value === REVIEW_TEMPLATE_OFF
                            ? REVIEW_TEMPLATE_OFF
                            : value;
                      void setBoardReviewTemplate(registry, project, listed, nextName).then(
                        setBoardProblem,
                      );
                    }}
                  />
                }
              />
            );
          })
        )}
        {boardProblem !== null && (
          <p role="alert" className="px-3 py-2 text-xs text-red-400">
            {boardProblem}
          </p>
        )}
      </SettingsSection>

      <TicketSkillSection />
    </div>
  );
}
