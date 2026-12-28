import { MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import { expect, it } from "vite-plus/test";

import { makeStartTurn } from "./threads";

const engine = {
  modes: new Array<RuntimeMode>(),
  refuseRestore: false,
  loseSetReply: false,
};

// SAFETY: the stand-ins give the effects the turn awaits and need no environment services.
const runStartTurn = makeStartTurn({
  setThreadRuntimeMode: ((input: { runtimeMode: RuntimeMode }) =>
    engine.refuseRestore && engine.modes.length > 0
      ? Effect.fail("restore refused")
      : Effect.suspend(() => {
          engine.modes.push(input.runtimeMode);
          // The first set commits, but its reply never arrives.
          return engine.loseSetReply && engine.modes.length === 1
            ? Effect.fail("reply lost")
            : Effect.void;
        })) as never,
  startThreadTurn: (() => Effect.fail("dispatch refused")) as never,
});

// SAFETY: the stand-in operations never read the environment services the real ones need.
const unused = {} as never;

it.each([
  {
    name: "puts back a stricter old mode",
    previous: "approval-required",
    refuseRestore: false,
    loseSetReply: false,
    error: "dispatch refused",
    modes: ["full-access", "approval-required"],
  },
  {
    name: "says which mode the thread was left in when the restore fails",
    previous: "approval-required",
    refuseRestore: true,
    loseSetReply: false,
    error: "The turn did not start, and the thread was left in full-access mode.",
    modes: ["full-access"],
  },
  {
    name: "puts a stricter old mode back when the first mode set loses its reply",
    previous: "approval-required",
    refuseRestore: false,
    loseSetReply: true,
    error: "reply lost",
    modes: ["full-access", "approval-required"],
  },
  {
    name: "puts auto back when a switch to full access fails",
    previous: "auto",
    refuseRestore: false,
    loseSetReply: false,
    error: "dispatch refused",
    modes: ["full-access", "auto"],
  },
] as const)("a failed turn after a mode change $name", async (row) => {
  engine.modes.length = 0;
  engine.refuseRestore = row.refuseRestore;
  engine.loseSetReply = row.loseSetReply;
  const turn = runStartTurn({
    threadId: ThreadId.make("t"),
    message: { messageId: MessageId.make("m"), role: "user", text: "", attachments: [] },
    runtimeMode: "full-access",
    interactionMode: "default",
    previousRuntimeMode: row.previous,
  }).pipe(
    Effect.flip,
    Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, unused),
    Effect.provideService(SecureRandom.SecureRandom, unused),
  );
  const error = await turn.pipe(Effect.runPromise);
  expect(error instanceof Error ? error.message : error).toBe(row.error);
  expect(engine.modes).toEqual(row.modes);
});
