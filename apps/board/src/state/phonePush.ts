import * as Option from "effect/Option";
import { Atom, type AtomRegistry } from "effect/reactivity";

import type { PhonePush } from "../connection/engineState";
import type { BoardOpenItems } from "../domain/forYou";
import {
  NO_PHONE_MEMORY,
  type PhoneBoard,
  phoneEvents,
  type PhoneMemory,
} from "../domain/phoneEvents";
import { PHONES_PATH, type PhoneRow, readPhones, withoutTokens } from "../domain/phones";
import { boardEngine } from "./boards";
import { forYouBoardsAtom } from "./forYou";
import { engineEnvironmentIdAtom, environmentSnapshotAtom } from "./projects";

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

/** One row per device across the projects, the newest token winning. */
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

/** Sends to every device registered in `projects`, then takes the rows FCM calls unregistered out of each file. */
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
  try {
    const phones = await readDevices(registry, projects);
    if (phones.length === 0) return record("no phone is registered.");
    const result = await bridge.send(
      push,
      phones.map((phone) => phone.token),
    );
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
    record(cause instanceof Error ? cause.message : String(cause));
  }
}

/** Every phone registered with a board project, read each time Settings, Phone opens and after a test. */
export const registeredPhonesAtom = Atom.writable(
  (get): ReadonlyArray<PhoneRow> | null => {
    void readDevices(get.registry, boardProjects(get.once(forYouBoardsAtom))).then(
      (phones) => get.setSelf(phones),
      () => get.setSelf([]),
    );
    return null;
  },
  (context, next: ReadonlyArray<PhoneRow> | null) => context.setSelf(next),
).pipe(Atom.withLabel("phone-registered"));

export async function sendTestPush(registry: AtomRegistry.AtomRegistry): Promise<void> {
  await pushToPhones(registry, boardProjects(registry.get(forYouBoardsAtom)), {
    title: "Agent Board test",
    body: "Notifications reach this phone.",
    data: null,
  });
  registry.refresh(registeredPhonesAtom);
}
