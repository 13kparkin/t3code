import { describe, expect, it } from "vite-plus/test";

import { missingRoleDefaultsWarning, serializePerBoard } from "./roleWriteRules";

describe("serializePerBoard", () => {
  it("runs queued writes for the same board in FIFO order without dropping any job", async () => {
    const order: Array<string> = [];
    let releaseFirst = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const first = serializePerBoard("board-a", async () => {
      order.push("start-1");
      await gate;
      order.push("end-1");
    });
    const second = serializePerBoard("board-a", async () => {
      order.push("run-2");
    });
    const third = serializePerBoard("board-a", async () => {
      order.push("run-3");
    });
    releaseFirst();
    await Promise.all([first, second, third]);
    expect(order).toEqual(["start-1", "end-1", "run-2", "run-3"]);
  });
});

describe("missingRoleDefaultsWarning", () => {
  it("warns when board.json has no desktop roleDefaults copy", () => {
    expect(missingRoleDefaultsWarning({})).not.toBeNull();
    expect(missingRoleDefaultsWarning({ roleDefaults: {} })).toBeNull();
  });
});
