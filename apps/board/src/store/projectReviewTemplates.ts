import * as Result from "effect/Result";

import { BOARDS_DIR } from "../domain/board";
import { parseProjectStore, PROJECT_FILE } from "../domain/projectCalls";
import type { ReviewTemplate } from "../domain/reviewTemplate";
import { changeProject, type ProjectFiles } from "./boardFiles";

const IGNORE_FILE = `${BOARDS_DIR}/.gitignore`;

/**
 * Mirrors desktop custom review templates read-only into `.agentboard/_project/project.json` so
 * mobile can pick them. Never creates `.agentboard/` in non-board projects, ensures `.gitignore`
 * exists before writing, and skips writing when the serialized list is unchanged.
 */
export async function syncProjectReviewTemplates(
  files: ProjectFiles,
  cwd: string,
  templates: ReadonlyArray<ReviewTemplate>,
): Promise<void> {
  const entries = await files.list(cwd, BOARDS_DIR);
  if (entries === null) return;
  const parsed = parseProjectStore(await files.read(cwd, PROJECT_FILE));
  if (Result.isFailure(parsed)) return;
  const current = parsed.success.reviewTemplates ?? [];
  if (JSON.stringify(current) === JSON.stringify(templates)) return;
  if (!entries.some((entry) => entry.path === IGNORE_FILE)) {
    await files.write(cwd, IGNORE_FILE, "*\n");
  }
  await changeProject(files, cwd, (store) => {
    const { reviewTemplates: _prev, ...rest } = store;
    return templates.length === 0 ? rest : { ...rest, reviewTemplates: [...templates] };
  });
}
