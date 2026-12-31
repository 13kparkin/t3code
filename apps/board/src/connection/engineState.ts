import type { EditorId } from "@t3tools/contracts/editor";

import type { ArtifactListing, ArtifactListingRequest } from "../domain/artifactListing";
import type { MoveAnswer, MoveFilesInput } from "../domain/board";
import type { PhoneKeyState, PhoneSendResult } from "../domain/phones";
import type { LivePricingSnapshot } from "../domain/routingCatalog";
import type {
  Recording,
  RecordingFile,
  RecordRequest,
  ScreenOff,
  ScreenTarget,
  Shot,
  TrackRange,
} from "../domain/recording";
import type { PhoneFirewall } from "../settings/phoneFirewall";

export type EngineState =
  | { readonly phase: "connecting" }
  | { readonly phase: "starting" }
  | { readonly phase: "installing" }
  | { readonly phase: "updating" }
  | { readonly phase: "install-needed" }
  | { readonly phase: "update-needed"; readonly found: string }
  | {
      readonly phase: "ready";
      readonly origin: string;
      /** `url` for an engine named by `AGENT_BOARD_ENGINE_URL`, which the app never updates. */
      readonly source: "service" | "url";
    }
  | { readonly phase: "offline"; readonly reason: string };

/** Whether T3's service accepts phones on the local network and tailnet, as `t3 status --json` reports it. */
export type NetworkAccess =
  | {
      readonly ok: true;
      readonly enabled: boolean;
      /** A `T3CODE_HOST` in the service's env, which wins over the switch. */
      readonly hostOverride: string | null;
    }
  | { readonly ok: false; readonly detail: string };

export type EngineTokenResult =
  | { readonly ok: true; readonly token: string }
  | { readonly ok: false; readonly error: "auth_failed" | "unavailable"; readonly detail: string };

/** What the preload script exposes on `window.board`. */
export interface BoardBridge {
  readonly reportFirstPaint: (epochMs: number) => void;
  readonly reportEngineConnected: (epochMs: number) => void;
  /** Writes one engine connection event to the log file in the app's user data folder. */
  readonly logConnection: (line: string) => void;
  readonly engineState: () => Promise<EngineState>;
  readonly onEngineState: (listener: (state: EngineState) => void) => () => void;
  readonly engineToken: () => Promise<EngineTokenResult>;
  readonly networkAccess: () => Promise<NetworkAccess>;
  /** Runs `t3 up --lan` or `--no-lan`, which restarts T3's service and stops running agent turns. */
  readonly setNetworkAccess: (enabled: boolean) => Promise<NetworkAccess>;
  /** Reads, never changes, whether the Hyper-V firewall keeps a phone from the engine's port. */
  readonly phoneFirewall: (port: number) => Promise<PhoneFirewall>;
  /** Answers the install or update question the footer is asking. */
  readonly answerPrompt: (accepted: boolean) => void;
  /** Shows the folder dialog in the user's WSL home. Null when the user cancels. */
  readonly pickFolder: () => Promise<FolderResult | null>;
  /** Checks a typed folder and returns its path inside WSL. */
  readonly resolveFolder: (text: string) => Promise<FolderResult>;
  /** The text of the file in the app's user data folder, empty when there is none. */
  readonly readLocalState: () => Promise<string>;
  readonly writeLocalState: (text: string) => Promise<void>;
  /** Daily cached OpenRouter pricing snapshot stored in user data; fetched only when automatic routing is on. */
  readonly openRouterCache: {
    readonly read: () => Promise<LivePricingSnapshot | null>;
    readonly refresh: (force?: boolean) => Promise<LivePricingSnapshot | null>;
  };
  /**
   * The pstack-t3 checkout the board's Claude instances load. It waits on the network only for a
   * missing checkout's first clone, and fetches newer skills behind the answer. `fresh` looks at
   * the disk again.
   */
  readonly ensurePstack: (fresh?: boolean) => Promise<PstackResult>;
  /** Hears the commit a background fetch moved the pstack-t3 checkout to. */
  readonly onPstackCommit: (listener: (commit: string) => void) => () => void;
  /** The raw `.agents/skills` SKILL.md listing for a project and the WSL home. */
  readonly listAgentSkills: (projectRoot: string) => Promise<string>;
  /** A board folder's artifact paths, listed on the engine's own machine. Null when the engine has to list them. */
  readonly listArtifacts: (request: ArtifactListingRequest) => Promise<ArtifactListing | null>;
  /** `git worktree list --porcelain -z` for a project root, or null when it cannot run. */
  readonly listGitWorktrees: (projectRoot: string) => Promise<string | null>;
  /** Whether an `origin` branch holds a worktree's HEAD, or null when it cannot tell. */
  readonly headOnOrigin: (worktree: string) => Promise<boolean | null>;
  /** `git ls-remote --heads` of the lab repo for these run branches, or null when it cannot run. */
  readonly labHeads: (branches: ReadonlyArray<string>) => Promise<string | null>;
  /** The Windows editors the app launches itself. Empty unless the engine is WSL on this PC. */
  readonly localEditors: () => Promise<ReadonlyArray<EditorId>>;
  /** Opens `path`, an engine path inside `root`, in a local editor. Null once it started, otherwise the reason. */
  readonly openLocalEditor: (
    editor: EditorId,
    path: string,
    root: string,
  ) => Promise<string | null>;
  /** Renames a call's artifacts folder from one board to another in the engine's Linux. */
  readonly moveCallFiles: (input: MoveFilesInput) => Promise<MoveAnswer>;
  readonly migrateLegacyEvidence: (
    artifactsDir: string,
    worktrees: ReadonlyArray<string>,
  ) => Promise<string>;
  readonly browser: BrowserHost;
  readonly appUpdate: AppUpdateHost;
  readonly recorder: RecorderHost;
  readonly phonePush: PhonePushHost;
}

export type RecorderState =
  | {
      readonly status: "idle";
      /** Why the last Record press recorded nothing. */
      readonly failed: { readonly callId: string; readonly message: string } | null;
    }
  | { readonly status: "starting"; readonly callId: string }
  | {
      readonly status: "recording";
      readonly callId: string;
      readonly title: string;
      readonly startedAt: string;
      readonly micMissing: boolean;
      /** Null for audio only. */
      readonly screen: CallScreen | null;
    };

export interface CallScreen {
  /** The picked window's title or the screen's name. */
  readonly name: string;
  readonly status: "on" | "full" | ScreenOff;
  readonly shots: number;
}

/** A window or screen the user can pick, listed by main. */
export interface ScreenSource {
  readonly id: string;
  readonly kind: "window" | "screen";
  readonly name: string;
  /** A `data:` URL. */
  readonly thumbnail: string;
}

export interface RecorderSnapshot {
  readonly state: RecorderState;
  readonly recordings: ReadonlyArray<Recording>;
  /** Why screen capture is off on this PC, or null when it can run. */
  readonly screenUnavailable: string | null;
  /** The calls whose screenshots are still copied in a board folder. */
  readonly screenCopies: ReadonlyArray<string>;
}

/** The call recorder, which the main process runs. Main refuses to start until consent is saved. */
export interface RecorderHost {
  /** Null off Windows, where there is no helper to record with. */
  readonly snapshot: () => Promise<RecorderSnapshot | null>;
  readonly onSnapshot: (listener: (snapshot: RecorderSnapshot) => void) => () => void;
  readonly start: (request: RecordRequest) => void;
  readonly stop: () => void;
  /** Removes every take of the call from this PC, true once none is left. Does nothing while that call records. */
  readonly deleteAudio: (callId: string) => Promise<boolean>;
  /** Opens a take's file in Windows' default app, since the engine cannot read files on this PC. `folder` when no app opens it and its folder opened instead. */
  readonly openFile: (file: RecordingFile) => Promise<"opened" | "folder" | "missing">;
  /** Samples of one track as 16-bit PCM, cut at its end, or null when the take is gone. */
  readonly readTrack: (range: TrackRange) => Promise<ArrayBuffer | null>;
  readonly screenSources: () => Promise<ReadonlyArray<ScreenSource>>;
  /** Lets this window's next `getDisplayMedia` capture that source, once. False for an unlisted id. */
  readonly pickScreen: (id: string) => Promise<boolean>;
  /** Main asks for a screenshot at `t` seconds of the take's audio. */
  readonly onSample: (listener: (t: number) => void) => () => void;
  /** Answers a sample with a WebP file. */
  readonly screenShot: (t: number, webp: ArrayBuffer) => void;
  readonly screenOff: (reason: ScreenOff) => void;
  /** Resumes screenshots after Pick again. */
  readonly screenOn: () => void;
  /** Copies the call's screenshots beside its transcript and names them, or rejects. */
  readonly placeScreens: (target: ScreenTarget) => Promise<ReadonlyArray<Shot>>;
  /** Removes the call's screenshot copy once its notes parse. */
  readonly settleScreens: (callId: string) => void;
  /** Removes the call's screenshot copy, true once none is left. */
  readonly deleteScreens: (callId: string) => Promise<boolean>;
}

/** The app's own release, which only the packaged app checks for and installs. */
export type AppUpdateState = {
  readonly current: string;
  /** Present while the main process checks. The other fields still hold the last result. */
  readonly checking?: true;
} & (
  | { readonly status: "disabled" | "unchecked" | "current" }
  | { readonly status: "available" | "downloaded"; readonly version: string }
  | { readonly status: "downloading"; readonly version: string; readonly percent: number }
  /** Null when the check failed, otherwise the release whose download failed, so it can be retried. */
  | { readonly status: "error"; readonly message: string; readonly version: string | null }
);

export interface AppUpdateHost {
  readonly state: () => Promise<AppUpdateState>;
  readonly onState: (listener: (state: AppUpdateState) => void) => () => void;
  /** Checks now, or joins the running check. The result arrives through `onState`. */
  readonly check: () => void;
  readonly download: () => void;
  /** `activeRuns` is the renderer's count. The main process refuses unless it is 0 and the update is downloaded. */
  readonly restart: (activeRuns: number) => void;
  readonly setPrereleases: (enabled: boolean) => void;
}

export type PstackResult =
  /** `commit` is null for a folder the board does not manage, or when git cannot tell. */
  | { readonly ok: true; readonly dir: string; readonly commit: string | null }
  | { readonly ok: false; readonly reason: string };

export type { PhoneKeyState, PhoneOutcome, PhoneSendResult } from "../domain/phones";

/** One notification, as the phone reads it. `data` is null for a test, which opens the app's first tab. */
export interface PhonePush {
  readonly title: string;
  readonly body: string;
  readonly data: { readonly route: string; readonly project: string } | null;
}

export interface PhonePushHost {
  readonly key: () => Promise<PhoneKeyState>;
  /** Shows the file dialog and saves the path. The state is unchanged when the user cancels. */
  readonly pickKey: () => Promise<PhoneKeyState>;
  readonly send: (push: PhonePush, tokens: ReadonlyArray<string>) => Promise<PhoneSendResult>;
}

export type FolderResult =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly reason: string };

export interface BrowserTabState {
  readonly id: string;
  readonly url: string;
  readonly title: string;
  readonly loading: boolean;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
}

/** Where the active tab's page is drawn, in window coordinates. */
export interface BrowserBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The user's tabs, each a native page that the main process lays over the window. */
export interface BrowserHost {
  /** An empty url opens a blank tab. */
  readonly open: (id: string, url: string) => void;
  readonly close: (id: string) => void;
  /** Null hides every page. */
  readonly activate: (id: string | null) => void;
  readonly navigate: (id: string, url: string) => void;
  readonly history: (id: string, delta: -1 | 1) => void;
  readonly reload: (id: string) => void;
  readonly reloadIgnoreCache?: (id: string) => void;
  readonly find?: (
    id: string,
    query: string,
    options?: { readonly forward?: boolean; readonly findNext?: boolean },
  ) => void;
  readonly stopFind?: (id: string) => void;
  readonly setZoom?: (id: string, factor: number) => void;
  readonly captureScreenshot?: (id: string) => Promise<string | null>;
  /** Null hides the active page, which a hidden or collapsed panel needs. */
  readonly setBounds: (bounds: BrowserBounds | null) => void;
  readonly onTabState: (listener: (state: BrowserTabState) => void) => () => void;
}
