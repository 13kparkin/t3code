import {
  type ReviewTemplate,
  SHIPPED_TEMPLATES,
  templateChecks,
} from "@agent-board/app/domain/reviewTemplate";
import { useAtomValue } from "@effect/atom-react";
import { StyleSheet, View } from "react-native";

import { AppText } from "../../AppText";
import { boardListAtom } from "../../board/files";
import { styles } from "../../styles";
import { DesktopOnlyNotice } from "../ui/DesktopOnlyNotice";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";

const templateSummary = (template: ReviewTemplate) =>
  `Author checks: ${template.authorChecks.join(", ") || "none"}. Lanes: ${template.lanes.map((lane) => lane.skill).join(", ") || "none"}. Quality checks: ${templateChecks(template).join(", ") || "none"}.`;

export function ReviewsPage() {
  const boardList = useAtomValue(boardListAtom);
  const boards =
    boardList !== null && !(boardList instanceof Error)
      ? boardList.boards.flatMap((entry) =>
          entry.listed.ok
            ? [{ key: entry.key, project: entry.project, board: entry.listed.board }]
            : [],
        )
      : [];

  return (
    <View style={pageStyles.container}>
      <Section
        title="Shipped templates"
        note="Custom review templates are stored on your PC and cannot be listed or edited from the phone."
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
        <DesktopOnlyNotice
          title="Custom templates"
          detail="Create, edit, duplicate, or delete templates in Agent Board on your PC."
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
            <Row
              key={entry.key}
              title={`${entry.project.title} / ${entry.board.name}`}
              description={`Template: ${entry.board.reviewTemplate ?? "Review loop"} · Ticket skill: ${entry.board.ticketSkill ?? "default"}`}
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
