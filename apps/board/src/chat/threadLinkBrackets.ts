import { hasThreadLinks, parseThreadLinkHref } from "@t3tools/shared/threadLinks";

const FENCE_LINE = /^ {0,3}(`{3,}(?![^`\n]*`)|~{3,})/;
const LABEL_ESCAPED_BRACKET = /`+[^`]*`+|\\\\|\\([[\]])/g;

function escapeLabelBrackets(label: string): string {
  return label.replace(LABEL_ESCAPED_BRACKET, (match, bracket: string | undefined) => {
    if (bracket === undefined) return match;
    return bracket === "[" ? "&#91;" : "&#93;";
  });
}

function findInlineCodeEnd(text: string, openStart: number, ticks: number): number {
  let index = openStart + ticks;
  while (index < text.length) {
    if (text[index] !== "`") {
      index += 1;
      continue;
    }
    let run = 0;
    while (text[index + run] === "`") run += 1;
    if (run === ticks) return index + run;
    index += run;
  }
  return -1;
}

function readLink(
  text: string,
  openBracket: number,
): {
  readonly labelStart: number;
  readonly labelEnd: number;
  readonly href: string;
  readonly end: number;
} | null {
  let index = openBracket + 1;
  while (index < text.length) {
    const char = text[index];
    if (char === "\n") return null;
    if (char === "\\") {
      index += 2;
      continue;
    }
    if (char === "`") {
      let ticks = 0;
      while (text[index + ticks] === "`") ticks += 1;
      const close = findInlineCodeEnd(text, index, ticks);
      index = close === -1 ? index + ticks : close;
      continue;
    }
    if (char === "[") return null;
    if (char === "]") break;
    index += 1;
  }
  if (text[index] !== "]" || text[index + 1] !== "(") return null;
  const labelStart = openBracket + 1;
  const labelEnd = index;
  let cursor = index + 2;
  while (text[cursor] === " " || text[cursor] === "\t") cursor += 1;
  let href = "";
  if (text[cursor] === "<") {
    const closeAngle = text.indexOf(">", cursor + 1);
    if (closeAngle === -1 || text.slice(cursor + 1, closeAngle).includes("\n")) return null;
    href = text.slice(cursor + 1, closeAngle);
    cursor = closeAngle + 1;
  } else {
    const start = cursor;
    let depth = 0;
    while (cursor < text.length) {
      const char = text[cursor];
      if (char === "\\") {
        cursor += 2;
        continue;
      }
      if (char === "(") {
        depth += 1;
        cursor += 1;
        continue;
      }
      if (char === ")") {
        if (depth === 0) break;
        depth -= 1;
        cursor += 1;
        continue;
      }
      if (char === " " || char === "\t" || char === "\n" || char === "\r") break;
      cursor += 1;
    }
    href = text.slice(start, cursor);
  }
  if (href === "") return null;
  while (text[cursor] === " " || text[cursor] === "\t") cursor += 1;
  if (text[cursor] === '"' || text[cursor] === "'") {
    const quote = text[cursor];
    cursor += 1;
    while (cursor < text.length) {
      if (text[cursor] === "\\") cursor += 2;
      else if (text[cursor] === quote) {
        cursor += 1;
        break;
      } else cursor += 1;
    }
    while (text[cursor] === " " || text[cursor] === "\t") cursor += 1;
  }
  if (text[cursor] !== ")") return null;
  return { labelStart, labelEnd, href, end: cursor + 1 };
}

function escapeThreadLinksInText(segment: string): string {
  let out = "";
  let cursor = 0;
  let index = 0;
  while (index < segment.length) {
    const char = segment[index];
    if (char === "`") {
      let ticks = 0;
      while (segment[index + ticks] === "`") ticks += 1;
      const close = findInlineCodeEnd(segment, index, ticks);
      index = close === -1 ? index + ticks : close;
      continue;
    }
    if (char === "\\") {
      index += 2;
      continue;
    }
    if (char === "[") {
      const link = readLink(segment, index);
      if (link !== null && parseThreadLinkHref(link.href) !== null) {
        const label = segment.slice(link.labelStart, link.labelEnd);
        const escaped = escapeLabelBrackets(label);
        if (escaped !== label) {
          out += segment.slice(cursor, link.labelStart) + escaped;
          cursor = link.labelEnd;
        }
        index = link.end;
        continue;
      }
    }
    index += 1;
  }
  return cursor === 0 ? segment : out + segment.slice(cursor);
}

/**
 * Rewrites escaped brackets (`\[`, `\]`) inside markdown thread-link labels to HTML character
 * references so `remark-math` does not parse them as display math, while leaving code spans,
 * fenced blocks, non-thread links, and genuine math outside thread links untouched.
 */
export function escapeThreadLinkBrackets(text: string): string {
  if ((!text.includes("\\[") && !text.includes("\\]")) || !hasThreadLinks(text)) return text;
  const lines = text.split(/(?<=\n)/);
  let fenceChar: string | null = null;
  let fenceLen = 0;
  let buffer = "";
  let out = "";
  for (const line of lines) {
    const match = FENCE_LINE.exec(line);
    const marker = match?.[1];
    if (fenceChar !== null) {
      out += line;
      if (
        marker !== undefined &&
        marker[0] === fenceChar &&
        marker.length >= fenceLen &&
        line.trim() === marker
      ) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }
    if (marker !== undefined) {
      if (buffer !== "") {
        out += escapeThreadLinksInText(buffer);
        buffer = "";
      }
      fenceChar = marker[0] ?? null;
      fenceLen = marker.length;
      out += line;
      continue;
    }
    buffer += line;
  }
  if (buffer !== "") out += escapeThreadLinksInText(buffer);
  return out;
}
