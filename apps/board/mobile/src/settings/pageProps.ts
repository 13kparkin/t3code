import type { SettingsInput } from "@agent-board/app/settings/settingsModel";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerSettings } from "@t3tools/contracts/settings";

/** What a page that edits engine settings receives; the shell renders it only once they exist. */
export interface EnginePageProps {
  readonly environmentId: EnvironmentId;
  readonly settings: ServerSettings;
  readonly save: (input: SettingsInput) => void;
}
