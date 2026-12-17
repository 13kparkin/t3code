import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import { refreshLimits } from "./refreshLimits";

const success: AtomCommandResult<unknown, unknown> = AsyncResult.success({ providers: [] });
const failure = (error: Error): AtomCommandResult<unknown, unknown> => AsyncResult.fail(error);

describe("refreshLimits", () => {
  it("issues no command without an environment", async () => {
    let calls = 0;
    const state = await refreshLimits(null, async () => {
      calls += 1;
      return success;
    });
    expect(calls).toBe(0);
    expect(state).toEqual({ phase: "idle" });
  });

  it("is idle after the command succeeds", async () => {
    const state = await refreshLimits(EnvironmentId.make("env-ok"), async () => success);
    expect(state).toEqual({ phase: "idle" });
  });

  it("carries the failure message when the command fails", async () => {
    const state = await refreshLimits(EnvironmentId.make("env-fail"), async () =>
      failure(new Error("probe timed out")),
    );
    expect(state).toEqual({ phase: "failed", message: "probe timed out" });
  });

  it("carries the message when the command rejects", async () => {
    const state = await refreshLimits(EnvironmentId.make("env-reject"), async () => {
      throw new Error("socket closed");
    });
    expect(state).toEqual({ phase: "failed", message: "socket closed" });
  });

  it("runs one command for concurrent manual refreshes", async () => {
    const environmentId = EnvironmentId.make("env-coalesce");
    let calls = 0;
    const run = async () => {
      calls += 1;
      return success;
    };
    const [a, b] = await Promise.all([
      refreshLimits(environmentId, run),
      refreshLimits(environmentId, run),
    ]);
    expect(calls).toBe(1);
    expect(a).toEqual(b);
  });
});
