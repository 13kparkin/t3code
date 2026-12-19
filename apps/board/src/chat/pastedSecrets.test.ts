import { describe, expect, it } from "vite-plus/test";

import { composerEscapeAction } from "./composerEscape";
import {
  detectSecretChips,
  maskSecretValue,
  removeSecretChip,
  toggleSecretReveal,
} from "./pastedSecrets";

const fakeBase62 = (length: number) =>
  "aBC3dEF7hJK9mNP2qRS4tUV6wXY8zAB0".repeat(Math.ceil(length / 32)).slice(0, length);

describe("pastedSecrets", () => {
  it("detects pasted API keys into masked in-memory chips", () => {
    const key = `ghp_${fakeBase62(36)}`;
    const result = detectSecretChips(key, []);
    expect(result?.chips).toHaveLength(1);
    expect(result?.chips[0]?.name).toBe("GITHUB_TOKEN");
    expect(result?.chips[0]?.revealed).toBe(false);
    expect(result?.remainingText).toBe("");
    expect(maskSecretValue(key)).toBe(`ghp_••••${key.slice(-4)}`);
  });

  it("preserves non-secret lines in a mixed multi-line paste", () => {
    const key = `ghp_${fakeBase62(36)}`;
    const result = detectSecretChips(`PORT=3000\nGITHUB_TOKEN=${key}\nHOST=localhost`, []);
    expect(result?.chips).toHaveLength(1);
    expect(result?.remainingText).toContain("PORT=3000");
    expect(result?.remainingText).toContain("HOST=localhost");
    expect(result?.remainingText).not.toContain(key);
  });

  it("ignores normal prose pastes", () => {
    expect(detectSecretChips("Please review the PR before merging", [])).toBeNull();
  });

  it("toggles reveal and removes chips cleanly", () => {
    const chips = [
      { id: 1, name: "GITHUB_TOKEN", value: "ghp_1234567890", revealed: false },
      { id: 2, name: "API_KEY", value: "sk-1234567890", revealed: false },
    ];
    const revealed = toggleSecretReveal(chips, 1);
    expect(revealed[0]?.revealed).toBe(true);
    expect(revealed[1]?.revealed).toBe(false);
    expect(removeSecretChip(revealed, 1).map((c) => c.id)).toEqual([2]);
  });

  it("prioritizes menu close, then queued edit cancel, then stopping a live turn on Escape", () => {
    expect(composerEscapeAction({ open: true, editing: true, live: true })).toBe("close-menu");
    expect(composerEscapeAction({ open: false, editing: true, live: true })).toBe("cancel-edit");
    expect(composerEscapeAction({ open: false, editing: false, live: true })).toBe("stop-turn");
    expect(composerEscapeAction({ open: false, editing: false, live: false })).toBe("none");
  });
});
