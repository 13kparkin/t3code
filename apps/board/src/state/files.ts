import { createEnvironmentRpcCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EditorId } from "@t3tools/contracts/editor";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProjectEntry } from "@t3tools/contracts/project";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { engineBridge } from "../connection/bridge";
import { connectionAtomRuntime } from "../connection/runtime";
import type { MenuEditor } from "../files/editorChoice";
import { failureText } from "../settings/failureText";
import { localStateField } from "../store/localState";
import { engineStateAtom } from "./engine";

const listEntries = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "board:files:list-entries",
  tag: WS_METHODS.projectsListEntries,
});
const openInEditorCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "board:files:open-in-editor",
  tag: WS_METHODS.shellOpenInEditor,
});

/** The entries directly inside a directory, which is relative to `cwd`. A failure throws the engine's own reason. */
export async function listFolder(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  cwd: string,
  directoryPath: string,
): Promise<ReadonlyArray<ProjectEntry>> {
  const result = await runAtomCommand(
    registry,
    listEntries,
    { environmentId, input: { cwd, directoryPath } },
    { reportFailure: false },
  );
  if (result._tag === "Success") return result.value.entries;
  throw new Error(failureText(result));
}

const lastEditor = localStateField("lastEditor");
/** The editor the user opened a file in last. The saved choice replaces null on launch. */
export const lastEditorAtom = lastEditor.atom;

/** The editors the desktop app launches itself, which main offers only for a WSL engine on this PC. */
export const localEditorsAtom = Atom.make<ReadonlyArray<EditorId>>((get) => {
  if (get(engineStateAtom).phase !== "ready") return [];
  void engineBridge.localEditors().then(
    (ids) => get.setSelf(ids),
    () => get.setSelf([]),
  );
  return [];
}).pipe(Atom.withLabel("local-editors"));

async function engineOpen(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  editor: EditorId,
  path: string,
  root: string,
): Promise<string | null> {
  const result = await runAtomCommand(
    registry,
    openInEditorCommand,
    { environmentId, input: { cwd: path, editor, position: {}, projectRoot: root } },
    { reportFailure: false },
  );
  return result._tag === "Success" ? null : failureText(result);
}

/**
 * Opens a file in an editor, launched by T3 on the engine's host or by the desktop app on this PC.
 * `path` is absolute, and `root` is the workspace it belongs to. A refusal returns the reason, and a
 * launch returns null.
 */
export async function openInEditor(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  editor: MenuEditor,
  path: string,
  root: string,
): Promise<string | null> {
  const refusal =
    editor.via === "engine"
      ? await engineOpen(registry, environmentId, editor.id, path, root)
      : await engineBridge.openLocalEditor(editor.id, path, root);
  if (refusal === null) void lastEditor.change(registry, () => editor.id);
  return refusal;
}
