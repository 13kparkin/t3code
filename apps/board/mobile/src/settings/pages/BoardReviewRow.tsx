import {
  isReviewTemplateOff,
  pickTemplate,
  REVIEW_TEMPLATE_OFF,
  REVIEW_TEMPLATE_OFF_LABEL,
  SHIPPED_TEMPLATES,
  SYSTEM_TEMPLATE,
} from "@agent-board/app/domain/reviewTemplate";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useContext, useState } from "react";

import { projectReviewTemplatesAtom } from "../../board/files";
import { saveBoardReviewTemplate } from "../roles/writeRoles";
import { Row } from "../ui/Row";
import { SelectSheet } from "../ui/SelectSheet";

export function BoardReviewRow({
  project,
  folder,
  boardName,
  reviewTemplate,
  ticketSkill,
  first,
}: {
  project: EnvironmentProject;
  folder: string;
  boardName: string;
  reviewTemplate: string | undefined;
  ticketSkill: string | undefined;
  first: boolean;
}) {
  const registry = useContext(RegistryContext);
  const custom = useAtomValue(projectReviewTemplatesAtom(project.workspaceRoot));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const currentValue = isReviewTemplateOff(reviewTemplate)
    ? REVIEW_TEMPLATE_OFF
    : (pickTemplate(reviewTemplate, custom)?.name ?? SYSTEM_TEMPLATE.name);
  const options = [
    {
      value: REVIEW_TEMPLATE_OFF,
      title: REVIEW_TEMPLATE_OFF_LABEL,
      description: "Turn review templates off for this board",
    },
    ...SHIPPED_TEMPLATES.map((template) => ({ value: template.name, title: template.name })),
    ...custom.map((template) => ({ value: template.name, title: template.name })),
  ];
  const onChange = (value: string) => {
    setSaving(true);
    setError(null);
    const nextName =
      value === SYSTEM_TEMPLATE.name
        ? undefined
        : value === REVIEW_TEMPLATE_OFF
          ? REVIEW_TEMPLATE_OFF
          : value;
    void saveBoardReviewTemplate(registry, { project, folder }, nextName, custom).then(
      (failure) => {
        setError(failure);
        setSaving(false);
      },
    );
  };
  return (
    <Row
      title={`${project.title} / ${boardName}`}
      description={error !== null ? error : `Ticket skill: ${ticketSkill ?? "default"}`}
      first={first}
      control={
        <SelectSheet
          label={`Review template for ${project.title} / ${boardName}`}
          value={currentValue}
          options={options}
          disabled={saving}
          onChange={onChange}
        />
      }
    />
  );
}
