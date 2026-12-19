import { describe, expect, it } from "vite-plus/test";

import { containsSensitiveText, maskSensitiveText } from "./broadcast";

describe("broadcast mode", () => {
  it("detects emails, IPs, tokens, and pairing links", () => {
    expect(containsSensitiveText("Contact alice@example.com")).toBe(true);
    expect(containsSensitiveText("Host 192.168.1.42")).toBe(true);
    expect(containsSensitiveText("ghp_aBC3dEF7hJK9mNP2qRS4tUV6wXY8zAB01234")).toBe(true);
    expect(containsSensitiveText("agentboard-phone://pair?code=secret123")).toBe(true);
    expect(containsSensitiveText("t3-pair://connect/abc")).toBe(true);
    expect(containsSensitiveText("Normal board card title")).toBe(false);
  });

  it("masks sensitive substrings without touching surrounding text", () => {
    const masked = maskSensitiveText("Email alice@example.com is ready");
    expect(masked).toContain("Email ");
    expect(masked).toContain(" is ready");
    expect(masked).not.toContain("alice@example.com");
    expect(masked).toContain("••••••••••••");
  });
});
