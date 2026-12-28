import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { EMPTY_ENVIRONMENT_THREAD_STATE } from "@t3tools/client-runtime/state/threads";
import * as Option from "effect/Option";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => {
  // The board's modules read the desktop bridge on import; these tests never call it.
  Object.assign(globalThis, { window: { board: {} } });
  return {
    run: vi.fn(async () => ({ _tag: "Success" })),
    threads: new Map<string, unknown>(),
  };
});

vi.mock("@t3tools/client-runtime/state/runtime", async (original) => ({
  ...(await original<object>()),
  runAtomCommand: mocks.run,
}));
vi.mock("../connection/runtime", async () => {
  const Layer = await import("effect/Layer");
  return { connectionAtomRuntime: Atom.runtime(Layer.empty) };
});
vi.mock("../state/threads", () => ({
  startTurn: "startTurn",
  environmentThreads: { stateAtom: (_environmentId: string, id: string) => mocks.threads.get(id) },
}));
vi.mock("../issues/issueAtoms", () => ({ runTrackerCall: vi.fn() }));

import { messageOrchestrator } from "../state/orchestratorMessage";
import { forYouSentAtom } from "./forYouAtoms";
import { answerItem } from "./actions";

const ENV = EnvironmentId.make("env");

function thread(id: string) {
  const state = Atom.make(AsyncResult.success(EMPTY_ENVIRONMENT_THREAD_STATE));
  mocks.threads.set(id, state);
  const load = (registry: AtomRegistry.AtomRegistry) =>
    registry.set(
      state,
      AsyncResult.success({
        ...EMPTY_ENVIRONMENT_THREAD_STATE,
        // SAFETY: messageOrchestrator reads only the thread's two modes.
        data: Option.some({
          thread: { runtimeMode: "full-access", interactionMode: "default" },
        } as never),
      }),
    );
  return { load };
}

describe("messages to an orchestrator whose thread is not loaded", () => {
  it("Given the thread loads later, then the message goes once it loads", async () => {
    mocks.run.mockClear();
    const registry = AtomRegistry.make();
    const orchestrator = thread("o-later");
    const sent = messageOrchestrator(registry, ENV, "o-later", async () => "hi");
    await Promise.resolve();
    expect(mocks.run).not.toHaveBeenCalled();
    orchestrator.load(registry);
    expect(await sent).toBeNull();
    expect(mocks.run).toHaveBeenCalledTimes(1);
  });

  it("Given a fixed command id, then the start-turn command carries it, so the engine runs a resend once", async () => {
    mocks.run.mockClear();
    const registry = AtomRegistry.make();
    thread("o-fixed").load(registry);
    await messageOrchestrator(registry, ENV, "o-fixed", async () => "hi", undefined, [], "move:1");
    expect(mocks.run).toHaveBeenCalledWith(
      registry,
      "startTurn",
      expect.objectContaining({ input: expect.objectContaining({ commandId: "move:1" }) }),
      { reportFailure: false },
    );
  });

  it("Given the thread never loads, then the send fails after the wait and nothing is sent", async () => {
    mocks.run.mockClear();
    vi.useFakeTimers();
    thread("o-never");
    const sent = messageOrchestrator(AtomRegistry.make(), ENV, "o-never", async () => "hi");
    await vi.advanceTimersByTimeAsync(15_000);
    vi.useRealTimers();
    expect(await sent).toBe("The orchestrator has not loaded yet. Try again in a moment.");
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("Given a For you card answered while the thread loads, then it reads as sent at once, which disables its buttons, and one message goes", async () => {
    mocks.run.mockClear();
    const registry = AtomRegistry.make();
    const orchestrator = thread("o-card");
    // SAFETY: answerItem reads only the card's id and its item's kind and status.
    const card = { origin: "file", id: "c1", item: { kind: "question", status: "open" } } as never;
    const target = { registry, environmentId: ENV, boardId: "b", projectId: "p" };
    const answered = answerItem(target, "o-card", card, { type: "choice", choice: "approve" });
    await Promise.resolve();
    expect(registry.get(forYouSentAtom)["b"]?.has("c1")).toBe(true);
    orchestrator.load(registry);
    expect(await answered).toBeNull();
    expect(mocks.run).toHaveBeenCalledTimes(1);
  });
});
