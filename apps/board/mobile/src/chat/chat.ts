import { isRunLive } from "@agent-board/app/chat/timeline";
import type { StartThreadTurnInput } from "@t3tools/client-runtime/operations";
import type { MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { Atom } from "effect/reactivity";
import type { Node, PhrasingContent, Root, Table, TableCell } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

const parser = unified().use(remarkParse).use(remarkGfm);

/** Reply text read by the parser under the desktop's react-markdown, or null when deep nesting overflows its stack. */
export function parseMarkdown(text: string): Root | null {
  try {
    return parser.parse(text);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

// A 255k-char reply drawn as one Text left the phone's list blank, so text drawn as written stops here.
const MAX_WRITTEN = 10_000;

/** Text the phone draws as written, cut to a length one Text can show. */
export const asWritten = (text: string): string =>
  text.length > MAX_WRITTEN ? `${text.slice(0, MAX_WRITTEN)}…` : text;

/** A node's own text, for syntax the phone draws as written. */
export const sourceOf = (node: Node, text: string): string =>
  asWritten(text.slice(node.position?.start.offset, node.position?.end.offset));

const CELL_PX_PER_CHAR = 10;
const CELL_PADDING = 16;
const MIN_CELL = 64;
const MAX_CELL = 220;

const textLength = (node: PhrasingContent | TableCell): number =>
  "value" in node
    ? node.value.length
    : "children" in node
      ? node.children.reduce((total, child) => total + textLength(child), 0)
      : 0;

export const tableColumnWidths = (table: Table) => {
  const longest: Array<number> = [];
  for (const row of table.children) {
    row.children.forEach((cell, column) => {
      longest[column] = Math.max(longest[column] ?? 0, textLength(cell));
    });
  }
  return longest.map((length) =>
    Math.min(MAX_CELL, Math.max(MIN_CELL, length * CELL_PX_PER_CHAR + CELL_PADDING)),
  );
};

/** Siblings never share a start, so it keys them without the array index. */
export const keyOf = (node: Node): number => node.position?.start.offset ?? 0;

const NOT_STREAMING = Atom.make(null).pipe(Atom.withLabel("phone-chat-not-streaming"));

/** Swapping to the null atom when blurred or backgrounded drops the subscription, which closes the stream. */
export const chatStream = <A>(
  stream: Atom.Atom<A>,
  focused: boolean,
  active: boolean,
): Atom.Atom<A | null> => (focused && active ? stream : NOT_STREAMING);

/**
 * LegendList fires onStartReached once per arrival at the top, so a failed older-history load never
 * fires again there. A drag within its start zone, half the viewport, retries it.
 */
export const shouldRetryHistory = (
  history: { readonly error: string | null },
  top: number,
  viewport: number,
): boolean => history.error !== null && top <= viewport / 2;

export const threadLive = (projection: Parameters<typeof isRunLive>[0] | null): boolean =>
  projection !== null && isRunLive(projection);

/** `live` queues the message behind the running turn and `fresh` starts a new session, as desktop sends them. */
export const userTurn = (
  thread: { readonly id: ThreadId } & Pick<StartThreadTurnInput, "runtimeMode" | "interactionMode">,
  messageId: MessageId,
  text: string,
  {
    live = false,
    fresh = false,
    modelSelection,
  }: {
    readonly live?: boolean;
    readonly fresh?: boolean;
    readonly modelSelection?: ModelSelection | null;
  } = {},
): StartThreadTurnInput => ({
  threadId: thread.id,
  message: { messageId, role: "user", text, attachments: [] },
  runtimeMode: thread.runtimeMode,
  interactionMode: thread.interactionMode,
  ...(modelSelection ? { modelSelection } : {}),
  ...(live ? { dispatchMode: "queue" as const } : {}),
  ...(fresh ? { freshContext: true } : {}),
});
