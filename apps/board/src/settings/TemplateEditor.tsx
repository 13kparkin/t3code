import { useAtomValue } from "@effect/atom-react";
import * as Result from "effect/Result";
import { type FormEvent, useState } from "react";

import {
  BLIND_LANE,
  EVERY_TICKET,
  projectSkillsOf,
  QUALITY_CHECK_LABELS,
  QUALITY_CHECKS,
  type ReviewTemplate,
  validateReviewTemplateSave,
} from "../domain/reviewTemplate";
import { templateSkillsAtom } from "../state/reviews";
import { buttonClass } from "./controls/buttonClass";
import { fieldClass } from "./controls/fieldClass";
import { Select } from "./controls/Select";
import { Switch } from "./controls/Switch";

type Mark = "none" | "check" | "lane";

const MARKS = [
  { value: "none", title: "Not used" },
  { value: "check", title: "Author check" },
  { value: "lane", title: "Reviewer lane" },
] as const;

const marksOf = (template: ReviewTemplate) =>
  new Map<string, Mark>([
    ...template.lanes.map((lane): [string, Mark] => [lane.skill, "lane"]),
    ...template.authorChecks.map((skill): [string, Mark] => [skill, "check"]),
  ]);

export function TemplateEditor({
  start,
  inPlace,
  custom,
  onSave,
  onCancel,
}: {
  start: ReviewTemplate | null;
  /** True when saving replaces `start`, so the name starts as its own. */
  inPlace: boolean;
  custom: ReadonlyArray<ReviewTemplate>;
  onSave: (template: ReviewTemplate) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(
    start === null ? "" : inPlace ? start.name : `Copy of ${start.name}`,
  );
  const [query, setQuery] = useState("");
  const [marks, setMarks] = useState(start === null ? new Map<string, Mark>() : marksOf(start));
  // A check name this app does not know is kept, so an older app never drops a newer one's pick.
  const [checks, setChecks] = useState<ReadonlyArray<string>>(start?.checks ?? []);
  const [error, setError] = useState<string | null>(null);
  const skills = useAtomValue(templateSkillsAtom);
  const projectsOf = new Map(skills.map((skill) => [skill.name, skill.projects.join(", ")]));
  // The app ships the blind lane as a role, so no skill folder lists it.
  const rows = [
    ...new Set([...skills.map((skill) => skill.name), BLIND_LANE, ...marks.keys()]),
  ].filter((skill) => skill.toLowerCase().includes(query.trim().toLowerCase()));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const picked = (mark: Mark) =>
      [...marks].filter(([, used]) => used === mark).map(([skill]) => skill);
    const authorChecks = picked("check");
    const laneSkills = picked("lane");
    const projectSkills = projectSkillsOf([...authorChecks, ...laneSkills], skills, start);
    const candidate: ReviewTemplate = {
      name: name.trim(),
      authorChecks,
      lanes: laneSkills.map(
        (skill) =>
          start?.lanes.find((lane) => lane.skill === skill) ?? { skill, runsWhen: EVERY_TICKET },
      ),
      ...(projectSkills.length > 0 ? { projectSkills } : {}),
      ...(checks.length > 0 ? { checks } : {}),
    };
    const checked = validateReviewTemplateSave(
      { replaces: inPlace ? (start?.name ?? null) : null, template: candidate },
      { custom, allowUnknownChecks: true },
    );
    if (Result.isFailure(checked)) {
      setError(checked.failure);
      return;
    }
    setError(null);
    onSave(checked.success.template);
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-2 px-3 py-2.5">
      <input
        aria-label="Template name"
        value={name}
        placeholder="Template name"
        onChange={(event) => setName(event.target.value)}
        className={`${fieldClass} w-72`}
      />
      <input
        aria-label="Search skills"
        type="search"
        value={query}
        placeholder="Search skills"
        onChange={(event) => setQuery(event.target.value)}
        className={`${fieldClass} w-72`}
      />
      <ul aria-label="Skills" className="flex max-h-72 flex-col gap-1 overflow-y-auto">
        {rows.map((skill) => (
          <li key={skill} className="flex items-center justify-between gap-4">
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="truncate font-mono text-[12px]">{skill}</span>
              {projectsOf.get(skill) && (
                <span className="truncate text-xs text-faint">{projectsOf.get(skill)}</span>
              )}
            </span>
            <Select
              label={`Use of ${skill}`}
              value={marks.get(skill) ?? "none"}
              options={MARKS}
              onChange={(mark) => setMarks(new Map(marks).set(skill, mark))}
            />
          </li>
        ))}
      </ul>
      <ul aria-label="Quality checks" className="flex flex-col gap-1">
        {QUALITY_CHECKS.map((check) => (
          <li key={check} className="flex items-center justify-between gap-4">
            <span className="text-[12px]">{QUALITY_CHECK_LABELS[check]}</span>
            <Switch
              label={QUALITY_CHECK_LABELS[check]}
              checked={checks.includes(check)}
              onChange={(on) =>
                setChecks(on ? [...checks, check] : checks.filter((entry) => entry !== check))
              }
            />
          </li>
        ))}
      </ul>
      {error !== null && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" className={buttonClass}>
          Save template
        </button>
        <button type="button" onClick={onCancel} className={buttonClass}>
          Cancel
        </button>
      </div>
    </form>
  );
}
