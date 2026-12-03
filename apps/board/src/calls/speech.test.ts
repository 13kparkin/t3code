import { describe, expect, it } from "vite-plus/test";

import { errorText } from "./speech";

describe("the text a failure shows", () => {
  it("Given an error from a main-process handler, then it shows the handler's reason without Electron's prefix", () => {
    const cause = new Error(
      "Error invoking remote method 'board:move-call-files': Error: The call's folder did not move: mv: Permission denied",
    );
    expect(errorText(cause)).toBe("The call's folder did not move: mv: Permission denied");
  });
});
