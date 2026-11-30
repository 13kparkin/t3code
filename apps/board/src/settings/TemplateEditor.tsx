import { useAtomValue } from "@effect/atom-react";
import { type FormEvent, useState } from "react";

import { EVERY_TICKET, projectSkillsOf, type ReviewTemplate } from "../domain/reviewTemplate";
import { templateSkillsAtom } from "../state/reviews";
import { buttonClass } from "./controls/buttonClass";
import { fieldClass } from "./controls/fieldClass";
import { Select } from "./controls/Select";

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

/** A name and the skills of the machine and of each project, each marked as an author check or a reviewer lane. A copied or edited template starts with its own marks. */
export function TemplateEditor({
  start,
  inPlace,
  taken,
  onSave,
  onCancel,
}: {
  start: ReviewTemplate | null;
  /** True when saving replaces `start`, so the name starts as its own. */
  inPlace: boolean;
  taken: ReadonlyArray<string>;
  onSave: (template: ReviewTemplate) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(
    start === null ? "" : inPlace ? start.name : `Copy of ${start.name}`,
  );
  const [query, setQuery] = useState("");
  const [marks, setMarks] = useState(start === null ? new Map<string, Mark>() : marksOf(start));
  const [error, setError] = useState<string | null>(null);
  const skills = useAtomValue(templateSkillsAtom);
  const projectsOf = new Map(skills.map((skill) => [skill.name, skill.projects.join(", ")]));
  const rows = [...new Set([...skills.map((skill) => skill.name), ...marks.keys()])].filter(
    (skill) => skill.toLowerCase().includes(query.trim().toLowerCase()),
  );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    const picked = (mark: Mark) =>
      [...marks].filter(([, used]) => used === mark).map(([skill]) => skill);
    if (trimmed === "") setError("Name the template.");
    else if (taken.includes(trimmed)) setError(`A template named ${trimmed} already exists.`);
    else if (picked("check").length + picked("lane").length === 0) setError("Pick a skill.");
    else {
      const projectSkills = projectSkillsOf([...picked("check"), ...picked("lane")], skills, start);
      onSave({
        name: trimmed,
        authorChecks: picked("check"),
        lanes: picked("lane").map(
          (skill) =>
            start?.lanes.find((lane) => lane.skill === skill) ?? { skill, runsWhen: EVERY_TICKET },
        ),
        ...(projectSkills.length > 0 ? { projectSkills } : {}),
      });
    }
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
