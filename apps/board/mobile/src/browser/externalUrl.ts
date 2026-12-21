const CONTROL_CHAR = /[\u0000-\u001f\u007f]/;
const EXPLICIT_SCHEME = /^([a-z][a-z0-9+.-]*):/i;
const HOST_PORT =
  /^(?:localhost|\[[0-9a-fA-F:]+\]|\d{1,3}(?:\.\d{1,3}){3}|[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+):\d{1,5}(?:[/?#]|$)/i;
const LOCAL_HOST = /^(localhost|127(\.\d{1,3}){3}|0\.0\.0\.0|\[::1\])(:\d+)?([/?#]|$)/i;

function parseSafeHttpUrl(candidate: string): string | null {
  if (CONTROL_CHAR.test(candidate)) return null;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.username !== "" || parsed.password !== "") return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export function safeExternalUrl(raw: string): string | null {
  if (CONTROL_CHAR.test(raw)) return null;
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  return parseSafeHttpUrl(trimmed);
}

export function safeTypedExternalUrl(raw: string): string | null {
  if (CONTROL_CHAR.test(raw)) return null;
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const schemeMatch = EXPLICIT_SCHEME.exec(trimmed);
  if (schemeMatch !== null) {
    const scheme = schemeMatch[1]?.toLowerCase() ?? "";
    if (scheme === "http" || scheme === "https") {
      return /^https?:\/\//i.test(trimmed) ? parseSafeHttpUrl(trimmed) : null;
    }
    if (!HOST_PORT.test(trimmed)) return null;
  }
  const candidate = `${LOCAL_HOST.test(trimmed) ? "http" : "https"}://${trimmed}`;
  return parseSafeHttpUrl(candidate);
}
