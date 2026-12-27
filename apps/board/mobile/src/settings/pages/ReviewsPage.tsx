import {
  isReviewTemplateOff,
  pickTemplate,
  REVIEW_TEMPLATE_OFF,
  REVIEW_TEMPLATE_OFF_LABEL,
  type ReviewTemplate,
  SHIPPED_TEMPLATES,
  SYSTEM_TEMPLATE,
  templateChecks,
} from "@agent-board/app/domain/reviewTemplate";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useContext, useState } from "react";
import { StyleSheet, View } from "react-native";

import { AppText } from "../../AppText";
import { boardListAtom, projectReviewTemplatesAtom } from "../../board/files";
import { styles } from "../../styles";
import { saveBoardReviewTemplate } from "../roles/writeRoles";
import { DesktopOnlyNotice } from "../ui/DesktopOnlyNotice";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { SelectSheet } from "../ui/SelectSheet";

const templateSummary = (template: ReviewTemplate) =>
  `Author checks: ${template.authorChecks.join(", ") || "none"}. Lanes: ${template.lanes.map((lane) => lane.skill).join(", ") || "none"}. Quality checks: ${templateChecks(template).join(", ") || "none"}.`;

function BoardReviewRow({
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

function SyncedCustomTemplates({ workspaceRoot }: { workspaceRoot: string }) {
  const custom = useAtomValue(projectReviewTemplatesAtom(workspaceRoot));
  if (custom.length === 0) return null;
  return (
    <>
      {custom.map((template) => (
        <Row
          key={template.name}
          title={template.name}
          description={templateSummary(template)}
          control={<AppText style={styles.tag}>Custom</AppText>}
        />
      ))}
    </>
  );
}

export function ReviewsPage() {
  const boardList = useAtomValue(boardListAtom);
  const boards =
    boardList !== null && !(boardList instanceof Error)
      ? boardList.boards.flatMap((entry) =>
          entry.listed.ok
            ? [
                {
                  key: entry.key,
                  project: entry.project,
                  folder: entry.listed.folder,
                  board: entry.listed.board,
                },
              ]
            : [],
        )
      : [];
  const firstProjectRoot = boards[0]?.project.workspaceRoot ?? null;

  return (
    <View style={pageStyles.container}>
      <Section
        title="Review templates"
        note="Shipped and synced custom templates can be picked for any board below. Create, edit, or delete custom templates on desktop or by asking your orchestrator."
      >
        {SHIPPED_TEMPLATES.map((template, index) => (
          <Row
            key={template.name}
            title={template.name}
            description={templateSummary(template)}
            first={index === 0}
            control={<AppText style={styles.tag}>System</AppText>}
          />
        ))}
        {firstProjectRoot !== null && <SyncedCustomTemplates workspaceRoot={firstProjectRoot} />}
        <DesktopOnlyNotice
          title="Custom template editing"
          detail="Create, edit, duplicate, or delete custom templates on desktop or via orchestrator chat approval."
        />
      </Section>

      <Section title="Boards">
        {boards.length === 0 ? (
          <Row
            title="No boards found"
            description="Boards appear here once synced from your PC."
            first
          />
        ) : (
          boards.map((entry, index) => (
            <BoardReviewRow
              key={entry.key}
              project={entry.project}
              folder={entry.folder}
              boardName={entry.board.name}
              reviewTemplate={entry.board.reviewTemplate}
              ticketSkill={entry.board.ticketSkill?.name}
              first={index === 0}
            />
          ))
        )}
      </Section>

      <Section title="Desktop only">
        <DesktopOnlyNotice
          title="Ticket skill"
          detail="Editing the ticket skill updates desktop local-state.json and notifies orchestrators."
          first
        />
      </Section>
    </View>
  );
}

const pageStyles = StyleSheet.create({
  container: { gap: 24 },
});
