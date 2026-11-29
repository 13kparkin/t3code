import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { getProviderSkillsForSlashMenu } from "@t3tools/client-runtime/providerSkills";
import type { EnvironmentId } from "@t3tools/contracts";
import { useContext, useState } from "react";

import {
  type ReviewTemplate,
  SYSTEM_TEMPLATE,
  takenNames,
  withTemplate,
} from "../domain/reviewTemplate";
import { editReviewTemplate, reviewTemplatesAtom, saveReviewTemplates } from "../state/reviews";
import { serverEnvironment } from "../state/server";
import { buttonClass } from "./controls/buttonClass";
import { SettingsRow } from "./SettingsRow";
import { SettingsSection } from "./SettingsSection";
import { TemplateEditor } from "./TemplateEditor";

const summary = (template: ReviewTemplate) =>
  `Author checks: ${template.authorChecks.join(", ") || "none"}. Lanes: ${template.lanes.map((lane) => lane.skill).join(", ") || "none"}.`;

/** The review templates: the system one, and the ones built here, which each board can pick from its orchestrator card. */
export function ReviewsPage({ environmentId }: { environmentId: EnvironmentId }) {
  const registry = useContext(RegistryContext);
  const custom = useAtomValue(reviewTemplatesAtom);
  const providers = useAtomValue(serverEnvironment.configValueAtom(environmentId))?.providers;
  const skills = getProviderSkillsForSlashMenu(
    (providers ?? [])
      .filter((provider) => provider.driver === "claudeAgent")
      .flatMap((provider) => provider.skills),
    true,
  )
    .map((skill) => skill.name)
    .toSorted();
  const [editing, setEditing] = useState<{
    readonly start: ReviewTemplate | null;
    readonly inPlace: boolean;
  } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const replaces = editing?.inPlace ? (editing.start?.name ?? null) : null;
  const save = (template: ReviewTemplate) => {
    const unchanged = JSON.stringify(template) === JSON.stringify(editing?.start);
    setEditing(null);
    // Each notice is a paid orchestrator turn, so a save that changes nothing sends none.
    if (replaces !== null && unchanged) return;
    setProblem(null);
    if (replaces === null) void saveReviewTemplates(registry, withTemplate(custom, null, template));
    else void editReviewTemplate(registry, replaces, template).then(setProblem);
  };

  return (
    <div className="flex flex-col gap-6">
      <SettingsSection
        title="Review templates"
        note="Every ticket runs its board's template with the review-loop skill's rules: a finding bar, fix rounds, and a question to you after two fix rounds with findings left."
      >
        {[SYSTEM_TEMPLATE, ...custom].map((template) => (
          <SettingsRow
            key={template.name}
            title={template.name}
            description={summary(template)}
            control={
              <span className="flex items-center gap-2">
                {template === SYSTEM_TEMPLATE && <span className="text-xs text-faint">System</span>}
                {template !== SYSTEM_TEMPLATE && (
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
                {template !== SYSTEM_TEMPLATE && (
                  <button
                    type="button"
                    aria-label={`Delete ${template.name}`}
                    onClick={() =>
                      void saveReviewTemplates(
                        registry,
                        custom.filter((entry) => entry !== template),
                      )
                    }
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
            taken={takenNames(custom, replaces)}
            skills={skills}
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
    </div>
  );
}
