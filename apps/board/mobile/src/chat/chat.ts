import type { StartThreadTurnInput } from "@t3tools/client-runtime/operations";
import type { MessageId, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import type { Node, Root } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

const parser = unified().use(remarkParse).use(remarkGfm);

/** Reply text read by the parser under the desktop's react-markdown, with GitHub's syntax as both apps use it. */
export const parseMarkdown = (text: string): Root => parser.parse(text);

/** A node's own text, for syntax the phone draws as written. */
export const sourceOf = (node: Node, text: string): string =>
  text.slice(node.position?.start.offset, node.position?.end.offset);

/** Siblings never share a start, so it keys them without the array index. */
export const keyOf = (node: Node): number => node.position?.start.offset ?? 0;

/** Only a web page opens from the phone; a file path names something on the engine's machine. */
export const isWebLink = (url: string): boolean => /^https?:\/\//i.test(url);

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

export const userTurn = (
  thread: { readonly id: ThreadId } & Pick<StartThreadTurnInput, "runtimeMode" | "interactionMode">,
  messageId: MessageId,
  text: string,
): StartThreadTurnInput => ({
  threadId: thread.id,
  message: { messageId, role: "user", text, attachments: [] },
  runtimeMode: thread.runtimeMode,
  interactionMode: thread.interactionMode,
});
