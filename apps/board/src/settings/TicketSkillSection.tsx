import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useContext, useState } from "react";

import { DEFAULT_TICKET_SKILL } from "../domain/ticketSkill";
import { setTicketSkill, templateSkillsAtom, ticketSkillAtom } from "../state/reviews";
import { Select } from "./controls/Select";
import { SettingsRow } from "./SettingsRow";
import { SettingsSection } from "./SettingsSection";

/** The skill every board's orchestrator writes a new ticket's details with, from the same list the template editor offers. */
export function TicketSkillSection() {
  const registry = useContext(RegistryContext);
  const saved = useAtomValue(ticketSkillAtom);
  const skills = useAtomValue(templateSkillsAtom);
  const [problem, setProblem] = useState<string | null>(null);
  const rows =
    saved === null || skills.some((skill) => skill.name === saved.name)
      ? skills
      : [{ name: saved.name, projects: [] }, ...skills];
  const options = [
    { value: "", title: `${DEFAULT_TICKET_SKILL} (default)` },
    ...rows.map((skill) => ({
      value: skill.name,
      title:
        skill.projects.length === 0 ? skill.name : `${skill.name} (${skill.projects.join(", ")})`,
    })),
  ];
  const pick = (name: string) => {
    if (name === (saved?.name ?? "")) return;
    setProblem(null);
    void setTicketSkill(
      registry,
      name === ""
        ? null
        : {
            name,
            projectSkill: skills.some((skill) => skill.name === name && skill.projects.length > 0),
          },
    ).then(setProblem);
  };

  return (
    <SettingsSection
      title="Ticket skill"
      note="Every board's orchestrator writes each new ticket's details with this skill, on the board and in a linked tracker issue."
    >
      <SettingsRow
        title="Ticket skill"
        description="Running orchestrators get the change from their next ticket."
        control={
          <Select
            label="Ticket skill"
            value={saved?.name ?? ""}
            options={options}
            onChange={pick}
          />
        }
      />
      {problem !== null && (
        <p role="alert" className="px-3 py-2 text-xs text-red-400">
          {problem}
        </p>
      )}
    </SettingsSection>
  );
}
