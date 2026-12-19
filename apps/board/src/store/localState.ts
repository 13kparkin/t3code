import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { engineBridge } from "../connection/bridge";
import { RoleOverride } from "../domain/board";
import { ReviewTemplate } from "../domain/reviewTemplate";
import { TicketSkill } from "../domain/ticketSkill";

const FileBox = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.optionalKey(Schema.Finite),
  height: Schema.optionalKey(Schema.Finite),
  open: Schema.optionalKey(Schema.Boolean),
  /** Raised past every other box of the board when the user presses it. */
  z: Schema.optionalKey(Schema.Finite),
  /** On a dragged canvas note, the orchestrator's place it was dragged from. */
  from: Schema.optionalKey(Schema.String),
});
export type FileBox = typeof FileBox.Type;

const LocalState = Schema.Struct({
  lastOpenedBoard: Schema.NullOr(
    Schema.Struct({ projectId: Schema.String, folder: Schema.String }),
  ),
  /** The ticket keys in the order the user dragged them to, by board id, then lane. */
  frameOrder: Schema.Record(
    Schema.String,
    Schema.Record(Schema.String, Schema.Array(Schema.String)),
  ).pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
  /** The canvas filters the user flipped from their default, `lane:<board id>:<filter id>`, and the ticket sections they collapsed, `sec:<id>`. */
  folded: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  threadShown: Schema.Record(Schema.String, Schema.Boolean).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed({})),
  ),
  /** Whether the app installs engine and provider updates itself. Both start off. */
  autoUpdate: Schema.Struct({ engine: Schema.Boolean, providers: Schema.Boolean }).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed({ engine: false, providers: false })),
  ),
  /** Whether the app offers its own test releases. Starts off. */
  appPrereleases: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  /** The release each item announced last, so a later launch does not announce it again. */
  announcedUpdates: Schema.Record(Schema.String, Schema.String).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed({})),
  ),
  /** The editor a file was last opened in, which the editor menu lists first. */
  lastEditor: Schema.NullOr(Schema.String).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  /** The latest automatic update of each item, by key. */
  automaticUpdates: Schema.Record(
    Schema.String,
    Schema.Struct({ version: Schema.String, at: Schema.String }),
  ).pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
  /** The templates the user built on the Reviews page. The system template is not stored. */
  reviewTemplates: Schema.Array(ReviewTemplate).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([])),
  ),
  /** The skill every board writes new ticket details with, set in Settings > Reviews; null for `create-ticket`. */
  ticketSkill: Schema.NullOr(TicketSkill).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /** Whether the user accepted the call recording notice. The main process reads it too, and records nothing until it is true. */
  recordingConsent: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  /** Whether the user accepted the screen notice too. Main captures no screen until both are true. */
  screenConsent: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  /**
   * The Artifacts area and the files sections opened from it, by board id then box key: `artifacts`,
   * `dir:<path>`, or `call:<id>`. `x` and `y` are canvas px from the area's place in the top row.
   * A dragged canvas note is kept here too, as `note:<id>`, at its place on the canvas.
   */
  fileBoxes: Schema.Record(Schema.String, Schema.Record(Schema.String, FileBox)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed({})),
  ),
  /** The provider instance, model and effort a new orchestrator starts on, set in Settings > Roles; null for the built-in default. */
  defaultOrchestrator: Schema.NullOr(
    Schema.Struct({ instanceId: Schema.String, model: Schema.String, effort: Schema.String }),
  ).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /** Each role's pick for every board. A board's own pick wins. */
  roleDefaults: Schema.Record(Schema.String, RoleOverride).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed({})),
  ),
  /** All-boards default for automatic model routing. Starts off for backwards compatibility. */
  autoRouting: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
});
export type LocalState = typeof LocalState.Type;

export const EMPTY_LOCAL_STATE: LocalState = {
  lastOpenedBoard: null,
  frameOrder: {},
  folded: [],
  threadShown: {},
  autoUpdate: { engine: false, providers: false },
  appPrereleases: false,
  announcedUpdates: {},
  automaticUpdates: {},
  lastEditor: null,
  reviewTemplates: [],
  ticketSkill: null,
  recordingConsent: false,
  screenConsent: false,
  fileBoxes: {},
  defaultOrchestrator: null,
  roleDefaults: {},
  autoRouting: false,
};

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(LocalState));

/** The app's user data folder, which only the main process can reach. */
export interface LocalStateStorage {
  readonly read: () => Promise<string>;
  readonly write: (text: string) => Promise<void>;
}

/** State that belongs to this machine and stays out of the project: what the user last had open. */
export function createLocalState(storage: LocalStateStorage) {
  let queue: Promise<unknown> = Promise.resolve();
  const read = async (): Promise<LocalState> =>
    Option.getOrElse(decode(await storage.read()), () => EMPTY_LOCAL_STATE);
  return {
    read,
    /** Reads, changes, and writes one update at a time, so two quick updates both land. */
    update: (change: (state: LocalState) => LocalState): Promise<LocalState> => {
      const next = queue.then(async () => {
        const state = change(await read());
        await storage.write(JSON.stringify(state));
        return state;
      });
      queue = next.catch(() => undefined);
      return next;
    },
  };
}

export const localState = createLocalState({
  read: engineBridge.readLocalState,
  write: engineBridge.writeLocalState,
});

/** One key of `local-state.json` as an atom that holds the empty default until the saved value loads. */
export function localStateField<K extends keyof LocalState>(key: K) {
  const atom = Atom.writable(
    (get): LocalState[K] => {
      void localState.read().then((state) => get.setSelf(state[key]));
      return EMPTY_LOCAL_STATE[key];
    },
    (context, next: LocalState[K]) => context.setSelf(next),
  ).pipe(Atom.keepAlive, Atom.withLabel(key));
  const change = (
    registry: AtomRegistry.AtomRegistry,
    edit: (value: LocalState[K]) => LocalState[K],
  ) => {
    registry.set(atom, edit(registry.get(atom)));
    return localState.update((state) => ({ ...state, [key]: edit(state[key]) }));
  };
  return { atom, change };
}
