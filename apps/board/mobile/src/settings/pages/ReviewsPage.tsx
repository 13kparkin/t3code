import {
  type ReviewTemplate,
  SHIPPED_TEMPLATES,
  templateChecks,
} from "@agent-board/app/domain/reviewTemplate";
import { useAtomValue } from "@effect/atom-react";
import { StyleSheet, View } from "react-native";

import { AppText } from "../../AppText";
import { boardListAtom, projectReviewTemplatesAtom } from "../../board/files";
import { styles } from "../../styles";
import { DesktopOnlyNotice } from "../ui/DesktopOnlyNotice";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { BoardReviewRow } from "./BoardReviewRow";

const templateSummary = (template: ReviewTemplate) =>
  `Author checks: ${template.authorChecks.join(", ") || "none"}. Lanes: ${template.lanes.map((lane) => lane.skill).join(", ") || "none"}. Quality checks: ${templateChecks(template).join(", ") || "none"}.`;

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
  const custom = useAtomValue(projectReviewTemplatesAtom(boards[0]?.project.workspaceRoot ?? ""));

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
        {custom.map((template) => (
          <Row
            key={template.name}
            title={template.name}
            description={templateSummary(template)}
            control={<AppText style={styles.tag}>Custom</AppText>}
          />
        ))}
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
