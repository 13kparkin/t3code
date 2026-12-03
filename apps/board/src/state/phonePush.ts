import * as Option from "effect/Option";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { engineBridge } from "../connection/bridge";
import type { PhoneKeyState, PhonePush, PhoneSendResult } from "../connection/engineState";
import type { BoardOpenItems } from "../domain/forYou";
import {
  NO_PHONE_MEMORY,
  type PhoneBoard,
  phoneEvents,
  type PhoneMemory,
} from "../domain/phoneEvents";
import {
  keyCanSend,
  PHONES_PATH,
  type PhoneRow,
  phonesGetNothing,
  readPhones,
  sendLogLine,
  withoutTokens,
} from "../domain/phones";
import { boardEngine } from "./boards";
import { forYouBoardsAtom } from "../foryou/forYouAtoms";
import { settingsPageAtom } from "../settings/settingsPage";
import { engineEnvironmentIdAtom, environmentSnapshotAtom } from "./projects";
import { clockAtom } from "./prStatus";

const bridge = window.board?.phonePush;

/** The last send and what came of it, which Settings shows. */
export const phoneLastSendAtom = Atom.make<{ readonly at: string; readonly text: string } | null>(
  null,
).pipe(Atom.keepAlive, Atom.withLabel("phone-last-send"));

/** Null until the shell snapshot arrives, so an engine request already open does not look new once it does. */
const phoneBoardsAtom = Atom.make((get): ReadonlyArray<PhoneBoard> | null => {
  const environmentId = get(engineEnvironmentIdAtom);
  const threads =
    environmentId === null ? undefined : get(environmentSnapshotAtom(environmentId))?.threads;
  if (threads === undefined) return null;
  return get(forYouBoardsAtom).map((board) => ({
    ...board,
    agents: threads.filter(
      (thread) =>
        board.orchestratorThreadId !== null &&
        thread.lineage.rootThreadId === board.orchestratorThreadId &&
        thread.id !== board.orchestratorThreadId &&
        thread.archivedAt === null &&
        thread.deletedAt === null,
    ),
  }));
}).pipe(Atom.withLabel("phone-boards"));

/** Mounted by the app: sends each new board event to the phones of its project. */
export const phonePushAtom = Atom.make((get): PhoneMemory => {
  const previous = Option.getOrElse(get.self<PhoneMemory>(), () => NO_PHONE_MEMORY);
  const boards = get(phoneBoardsAtom);
  if (boards === null) return previous;
  const { memory, events } = phoneEvents(previous, boards);
  for (const { title, body, data } of events) {
    void pushToPhones(get.registry, [data.project], { title, body, data });
  }
  return memory;
}).pipe(Atom.keepAlive, Atom.withLabel("phone-push"));

const boardProjects = (boards: ReadonlyArray<BoardOpenItems>) => [
  ...new Set(boards.map((board) => board.workspaceRoot)),
];

async function readDevices(
  registry: AtomRegistry.AtomRegistry,
  projects: ReadonlyArray<string>,
): Promise<ReadonlyArray<PhoneRow>> {
  const environmentId = registry.get(engineEnvironmentIdAtom);
  if (environmentId === null) return [];
  const { files } = boardEngine(registry, environmentId);
  const rows: PhoneRow[] = [];
  for (const project of projects) rows.push(...readPhones(await files.read(project, PHONES_PATH)));
  const devices = new Map<string, PhoneRow>();
  for (const row of rows.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
    if (!devices.has(row.deviceId)) devices.set(row.deviceId, row);
  }
  return [...devices.values()];
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

async function pushToPhones(
  registry: AtomRegistry.AtomRegistry,
  projects: ReadonlyArray<string>,
  push: PhonePush,
): Promise<void> {
  const record = (text: string) =>
    registry.set(phoneLastSendAtom, {
      at: new Date().toISOString(),
      text: `${push.title}: ${text}`,
    });
  const environmentId = registry.get(engineEnvironmentIdAtom);
  if (bridge === undefined || environmentId === null) return;
  let phones: ReadonlyArray<PhoneRow> = [];
  const log = (result: PhoneSendResult | Error) =>
    engineBridge.logConnection(
      `${new Date().toISOString()}\tphone-push\t${sendLogLine(push.title, phones, result)}`,
    );
  try {
    phones = await readDevices(registry, projects);
    if (phones.length === 0) return record("no phone is registered.");
    const result = await bridge.send(
      push,
      phones.map((phone) => phone.token),
    );
    log(result);
    if (!result.ok) return record(result.reason);
    const dead = new Set(
      phones
        .filter((_, index) => result.outcomes[index] === "unregistered")
        .map((phone) => phone.token),
    );
    const failed = result.outcomes.filter((outcome) => outcome.startsWith("failed"));
    const sent = result.outcomes.length - dead.size - failed.length;
    record(
      [
        `sent to ${plural(sent, "phone")}`,
        ...(dead.size > 0 ? [`removed ${plural(dead.size, "uninstalled phone")}`] : []),
        ...failed,
      ].join(", ") + ".",
    );
    if (dead.size === 0) return;
    const { files } = boardEngine(registry, environmentId);
    for (const project of projects) {
      const next = withoutTokens(await files.read(project, PHONES_PATH), dead);
      if (next !== null) await files.write(project, PHONES_PATH, next);
    }
  } catch (cause) {
    const error = cause instanceof Error ? cause : new Error(String(cause));
    log(error);
    record(error.message);
  }
}

/** The key the main process sends with. Null until read, and without the desktop app. */
export const phoneKeyAtom = Atom.writable(
  (get): PhoneKeyState | null => {
    const last = Option.getOrElse(get.self<PhoneKeyState | null>(), () => null);
    // Main blocks on the key file for each ask, so the clock asks only until the key can send.
    if (last === null || !keyCanSend(last)) get(clockAtom);
    get(settingsPageAtom);
    void bridge?.key().then((key) => get.setSelf(key));
    return last;
  },
  (context, next: PhoneKeyState | null) => context.setSelf(next),
).pipe(Atom.withLabel("phone-key"));

/** One string, so a read follows a change of projects and not every change on a board. */
const phoneProjectsAtom = Atom.make((get) =>
  JSON.stringify(boardProjects(get(forYouBoardsAtom))),
).pipe(Atom.withLabel("phone-projects"));

/** Every phone registered with a board project. */
export const registeredPhonesAtom = Atom.make((get): ReadonlyArray<PhoneRow> | Error | null => {
  // Nothing tells this app that a phone registered, so the list is read again.
  get(clockAtom);
  get(settingsPageAtom);
  get(phoneProjectsAtom);
  void readDevices(get.registry, boardProjects(get.once(forYouBoardsAtom))).then(
    (phones) => get.setSelf(phones),
    (cause) => get.setSelf(cause instanceof Error ? cause : new Error(String(cause))),
  );
  return Option.getOrElse(get.self<ReadonlyArray<PhoneRow> | Error | null>(), () => null);
}).pipe(Atom.withLabel("phone-registered"));

/** The phone list is read only while the key cannot send. */
export const phonesGetNothingAtom = Atom.make((get): boolean => {
  const key = get(phoneKeyAtom);
  if (key === null || keyCanSend(key)) return false;
  const phones = get(registeredPhonesAtom);
  return Array.isArray(phones) && phonesGetNothing(phones, key);
}).pipe(Atom.withLabel("phones-get-nothing"));

export async function sendTestPush(registry: AtomRegistry.AtomRegistry): Promise<void> {
  await pushToPhones(registry, boardProjects(registry.get(forYouBoardsAtom)), {
    title: "Agent Board test",
    body: "Notifications reach this phone.",
    data: null,
  });
  registry.refresh(registeredPhonesAtom);
}
