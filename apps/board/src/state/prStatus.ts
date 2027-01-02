import { useAtomValue } from "@effect/atom-react";
import {
  createLinkedPullRequestSummaryAtomFamily,
  createPullRequestEnvironmentAtoms,
} from "@t3tools/client-runtime/state/pull-requests";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { PullRequestRef } from "@t3tools/contracts/pullRequest";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
import { createContext, useContext, useMemo } from "react";

import { useArtifacts } from "../artifacts/ArtifactsContext";
import { evidenceFile } from "../domain/artifact";
import {
  CI_LOCAL_FILE,
  type CiLocal,
  type ConditionState,
  evaluateReadiness,
  type PrLive,
  type ReviewEvidence,
  reviewEvidenceFileInfo,
  SMOKE_FILE,
  type Smoke,
} from "../domain/readiness";
import { stoppedSupervisorsMap } from "../domain/board";
import { BLIND_FILE, type Blind, type Quality, QUALITY_FILE } from "../domain/quality";
import type { QualityGate } from "../domain/reviewTemplate";
import { SUPERVISOR_ROLE } from "../domain/roleRegistry";
import { connectionAtomRuntime } from "../connection/runtime";
import { noteText } from "../domain/ticket";
import type { Overlay } from "../domain/ticketOverlay";
import type { Addition } from "../domain/additions";
import { locate, trimSlashes } from "../files/target";
import { ROLES } from "../orchestrator/roles";
import type { Artifact } from "../store/artifacts";
import type { FamilyRow, TicketView } from "./boardModel";
import { projectBoardsAtom } from "./boards";
import {
  artifactContentsAtom,
  artifactContentsKey,
  ciLocalAtom,
  ciLocalKey,
  type LoadedArtifact,
  blindAtom,
  qualityAtom,
  reviewEvidenceAtom,
  reviewEvidenceKey,
  smokeAtom,
} from "./artifacts";
import { threadFamilies } from "./family";
import { buildLive, sameRef, ticketPrRef, trackRunning } from "./prLive";
import { useRequiredLanes } from "./reviews";
import { sessionStoppedSupervisorsAtom } from "./supervisorStatus";

export const pullRequestEnvironment = createPullRequestEnvironmentAtoms(connectionAtomRuntime);
const summaryOf = createLinkedPullRequestSummaryAtomFamily(connectionAtomRuntime);

/** How often a pull request's checks are read again. T3 reads a head with checks still running this often. */
const CHECKS_POLL_MS = 45_000;
const CLOCK_MS = 30_000;

/** Reads of the clock for the stuck rule, which moves with time and not with any data. */
export const clockAtom = Atom.make((get): number => {
  const timer = setInterval(() => get.refreshSelf(), CLOCK_MS);
  get.addFinalizer(() => clearInterval(timer));
  return Date.now();
}).pipe(Atom.withLabel("board-clock"));

const RUNNING_STORE = "board:pr-running";
const RUNNING_KEEP_MS = 24 * 60 * 60_000;
const decodeRunning = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.Tuple([Schema.String, Schema.Number]))),
);

/**
 * When each running check was first seen, across every pull request the board watches. It is
 * kept in local storage, so a reload or a restart does not make a long-running check look new.
 */
const runningSince = new Map<string, number>(
  Option.getOrElse(decodeRunning(localStorage.getItem(RUNNING_STORE) ?? "[]"), () => []).filter(
    ([, since]) => Date.now() - since < RUNNING_KEEP_MS,
  ),
);

const decodeFamilyKey = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Tuple([EnvironmentId, Schema.String])),
);
const decodePrKey = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Tuple([EnvironmentId, Schema.String, PullRequestRef])),
);

let savedRunning = localStorage.getItem(RUNNING_STORE);

function saveRunning() {
  const text = JSON.stringify([...runningSince]);
  if (text === savedRunning) return;
  savedRunning = text;
  localStorage.setItem(RUNNING_STORE, text);
}

const NO_LINKS: ReadonlyArray<ThreadPullRequestLink> = [];

/** Every pull request link the thread family carries, from the shell stream and the family read. */
const familyLinksAtom = Atom.family((key: string) => {
  const [environmentId, orchestratorThreadId] = decodeFamilyKey(key);
  return Atom.make((get): ReadonlyArray<ThreadPullRequestLink> => {
    const threads = get(threadFamilies.snapshotAtom(environmentId))?.threads;
    if (threads === undefined) return NO_LINKS;
    return threads
      .filter((thread) => thread.lineage.rootThreadId === orchestratorThreadId)
      .flatMap((thread) => thread.pullRequests ?? []);
  }).pipe(Atom.withLabel(`board-pr-links:${key}`));
});

/** Reads a pull request's checks again on a timer, while the board has it on screen. */
const checksPollAtom = Atom.family((key: string) => {
  const [environmentId, , ref] = decodePrKey(key);
  const checksAtom = pullRequestEnvironment.checks({ environmentId, input: ref });
  return Atom.make((get): null => {
    const timer = setInterval(() => {
      const state = AsyncResult.getOrElse(get.registry.get(checksAtom), () => null)?.state;
      if (state === undefined || state === "open") get.registry.refresh(checksAtom);
    }, CHECKS_POLL_MS);
    get.addFinalizer(() => clearInterval(timer));
    return null;
  });
});

/**
 * One pull request as the board shows it, keyed by `[environmentId, orchestratorThreadId, ref]`
 * as JSON. The value is null until some source answers. It keeps its identity while nothing
 * about the pull request changes, and marks `board:pr-event` when something does.
 */
export const prLiveAtom = Atom.family((key: string) => {
  const [environmentId, orchestratorThreadId, ref] = decodePrKey(key);
  const summaryAtom = summaryOf({ environmentId, input: ref });
  const checksAtom = pullRequestEnvironment.checks({ environmentId, input: ref });
  const linksAtom = familyLinksAtom(JSON.stringify([environmentId, orchestratorThreadId]));
  let last: PrLive | null = null;
  let syncedAt: string | null = null;
  return Atom.make((get): PrLive | null => {
    get(checksPollAtom(key));
    const link = get(linksAtom).find((entry) => sameRef(ref, entry));
    const summary = AsyncResult.getOrElse(get(summaryAtom), () => null);
    const checks = AsyncResult.getOrElse(get(checksAtom), () => null);
    // A new snapshot from the engine says the checks moved, so the list is read again at once.
    const synced = link?.snapshot?.syncedAt ?? null;
    if (synced !== null && synced !== syncedAt) {
      const first = syncedAt === null;
      syncedAt = synced;
      if (!first) queueMicrotask(() => get.registry.refresh(checksAtom));
    }
    // Until the list is read, nothing says which checks stopped, so the clocks stay as they are.
    const runs = checks === null ? [] : trackRunning(runningSince, key, checks.checks, Date.now());
    saveRunning();
    const next = buildLive({ link, summary, checks, runs });
    if (JSON.stringify(next) === JSON.stringify(last)) return last;
    last = next;
    if (next !== null) {
      performance.mark("board:pr-event", {
        detail: { number: ref.number, state: next.checksState },
      });
    }
    return next;
  }).pipe(Atom.withLabel(`board-pr:${key}`));
});

const NO_PR = Atom.make<PrLive | null>(null).pipe(Atom.withLabel("board-pr:none"));
const NO_CI_LOCAL = Atom.make<CiLocal | null | undefined>(null).pipe(
  Atom.withLabel("board-ci-local:none"),
);
const NO_SMOKE = Atom.make<Smoke | null | undefined>(null).pipe(Atom.withLabel("board-smoke:none"));
const NO_QUALITY = Atom.make<Quality | null | undefined>(null).pipe(
  Atom.withLabel("board-quality:none"),
);
const NO_BLIND = Atom.make<Blind | null | undefined>(null).pipe(Atom.withLabel("board-blind:none"));
const EMPTY_REVIEWS: ReadonlyArray<ReviewEvidence> = [];
const NO_REVIEW_EVIDENCE = Atom.make<ReadonlyArray<ReviewEvidence> | undefined>(EMPTY_REVIEWS).pipe(
  Atom.withLabel("board-review-evidence:none"),
);

export interface PrContextValue {
  readonly project: EnvironmentProject;
  readonly folder: string;
  readonly orchestratorThreadId: string;
  readonly family: ReadonlyArray<FamilyRow>;
  readonly tickets: ReadonlyArray<TicketView>;
  /** The orchestrator's merge-order note for each ticket it asked to merge, by ticket key. */
  readonly mergeOrderNotes: ReadonlyMap<string, string>;
  /** Why a merged ticket's worktree was kept, by ticket key. */
  readonly keptWorktrees: ReadonlyMap<string, string | null>;
  /** The text of the board's `decisions.tsv`, or null before it is read. */
  readonly decisions: string | null;
  /** The `additions.json` items the user has not hidden, then the files the user pinned to the canvas. */
  readonly additions: ReadonlyArray<Addition>;
  readonly overlay: Overlay;
  readonly reviewEnabled: boolean;
  /** The quality checks and blind lane the board's review template turns on. */
  readonly checks: ReadonlyArray<QualityGate>;
}

const NO_STOPPED: ReadonlyMap<string, string> = new Map();

const PrContext = createContext<PrContextValue | null>(null);
export const PrProvider = PrContext.Provider;

export function usePrContext(): PrContextValue {
  const value = useContext(PrContext);
  if (value === null) throw new Error("A pull request hook needs a PrProvider");
  return value;
}

/** User-stopped supervisor map from `board.json` merged with any unsaved session stops. */
export function useStoppedSupervisors(): ReadonlyMap<string, string> {
  const { project, folder } = usePrContext();
  const listing = useAtomValue(projectBoardsAtom(project.id));
  const session = useAtomValue(sessionStoppedSupervisorsAtom).get(`${project.id}/${folder}`);
  return useMemo(() => {
    const match =
      listing.status === "ready" ? listing.boards.find((entry) => entry.folder === folder) : null;
    const fromDisk = match != null && match.ok ? stoppedSupervisorsMap(match.board) : NO_STOPPED;
    if (session === undefined || session.size === 0) return fromDisk;
    return new Map([...fromDisk, ...session]);
  }, [listing, folder, session]);
}

export interface TicketPr {
  /** Null when the ticket has no pull request the board can name. */
  readonly ref: PullRequestRef | null;
  /** Names the ref for the atoms keyed by it, such as `prLiveAtom`. */
  readonly key: string | null;
  /** Null until the host or the engine has answered. */
  readonly live: PrLive | null;
  readonly now: number;
}

/** The ticket's pull request and what the host says about it now. A null view has none. */
export function useTicketPr(view: TicketView | null): TicketPr {
  const { project, orchestratorThreadId, family } = usePrContext();
  const ref = useMemo(() => {
    if (view === null) return null;
    const own = new Set(view.agents.map((agent) => agent.id));
    const links = family.filter((row) => own.has(row.id)).flatMap((row) => row.pullRequests ?? []);
    return ticketPrRef(view.ticket, links, project);
  }, [view, family, project]);
  const key =
    ref === null ? null : JSON.stringify([project.environmentId, orchestratorThreadId, ref]);
  const live = useAtomValue(key === null ? NO_PR : prLiveAtom(key));
  return { ref, key, live, now: useAtomValue(clockAtom) };
}

const REVIEW_ROLES: ReadonlySet<string> = new Set(
  ROLES.filter((role) => role.t3Role === "review").map((role) => role.name),
);

/** A `ci-local.txt` evidence file read for `head`, null with no file, or undefined until read. */
export function useCiLocal(
  file: Artifact | undefined,
  head: string | null,
): CiLocal | null | undefined {
  const { files } = useArtifacts();
  const located = file === undefined ? null : locate(files.roots, file.absolutePath);
  return useAtomValue(
    located === null
      ? NO_CI_LOCAL
      : ciLocalAtom(ciLocalKey(files.environmentId, located.root.cwd, located.path, head)),
  );
}

function useEvidenceKey(view: TicketView | null, name: string): string | null {
  const { index, files } = useArtifacts();
  const file = view === null ? undefined : evidenceFile(index.byTicket.get(view.ticket.key), name);
  const at = file === undefined ? null : locate(files.roots, file.absolutePath);
  return at === null ? null : artifactContentsKey(files.environmentId, at.root.cwd, at.path);
}

export function useTicketSmoke(view: TicketView | null): Smoke | null | undefined {
  const key = useEvidenceKey(view, SMOKE_FILE);
  return useAtomValue(key === null ? NO_SMOKE : smokeAtom(key));
}

function useTicketQuality(view: TicketView | null, wanted: boolean): Quality | null | undefined {
  const key = useEvidenceKey(view, QUALITY_FILE);
  return useAtomValue(key === null || !wanted ? NO_QUALITY : qualityAtom(key));
}

function useTicketBlind(view: TicketView | null, wanted: boolean): Blind | null | undefined {
  const key = useEvidenceKey(view, BLIND_FILE);
  return useAtomValue(key === null || !wanted ? NO_BLIND : blindAtom(key));
}

function useTicketReviewEvidence(
  view: TicketView | null,
  wanted: boolean,
): ReadonlyArray<ReviewEvidence> | undefined {
  const { index, files, loaded } = useArtifacts();
  const key = useMemo(() => {
    if (!wanted || !loaded || view === null) return null;
    const artifacts = index.byTicket.get(view.ticket.key) ?? [];
    const located = artifacts
      .filter((artifact) => reviewEvidenceFileInfo(artifact.path) !== null)
      .flatMap((artifact) => {
        const at = locate(files.roots, artifact.absolutePath);
        return at === null ? [] : [at];
      });
    const first = located[0];
    if (first === undefined) return "";
    return reviewEvidenceKey(
      files.environmentId,
      first.root.cwd,
      located.map((entry) => entry.path),
    );
  }, [wanted, loaded, view, index, files]);
  const value = useAtomValue(
    key === null || key === "" ? NO_REVIEW_EVIDENCE : reviewEvidenceAtom(key),
  );
  if (!wanted) return EMPTY_REVIEWS;
  if (key === null) return undefined;
  return key === "" ? EMPTY_REVIEWS : value;
}

const NO_NOTE = Atom.make<LoadedArtifact>({ status: "loading" }).pipe(
  Atom.withLabel("board-note:none"),
);

/**
 * The text of one of a ticket's evidence notes, null when it has none, undefined until read.
 * shortcut: read once per mount, so a note fixed while its card shows clears on the next mount;
 * re-read on a timer like `smokeAtom` if a stale flag confuses users.
 */
function useTicketNote(
  { environmentId, workspaceRoot }: EnvironmentProject,
  evidence: ReadonlyArray<Artifact> | undefined,
  listed: boolean,
  name: string,
): string | null | undefined {
  const file = useMemo(() => evidenceFile(evidence, name), [evidence, name]);
  // A board's folder is inside its project, so the note reads under the project's root.
  const cwd = trimSlashes(workspaceRoot);
  const read = useAtomValue(
    file === undefined
      ? NO_NOTE
      : artifactContentsAtom(
          artifactContentsKey(environmentId, cwd, file.absolutePath.slice(cwd.length + 1)),
        ),
  );
  return noteText(listed, file === undefined ? null : read);
}

/** A ticket's `design.md` and `diagnosis.md` texts, from its own files, for the Sources flag. */
export const useTicketNotes = (
  project: EnvironmentProject,
  evidence: ReadonlyArray<Artifact> | undefined,
  listed: boolean,
) => ({
  design: useTicketNote(project, evidence, listed, "design.md"),
  diagnosis: useTicketNote(project, evidence, listed, "diagnosis.md"),
});

/**
 * The merge-ready conditions for a ticket, computed from the board's files and the host's
 * checks. A null view has none.
 */
export function useTicketReadiness(view: TicketView | null): ReadonlyArray<ConditionState> | null {
  const { project, folder, tickets, mergeOrderNotes, reviewEnabled, checks } = usePrContext();
  const listing = useAtomValue(projectBoardsAtom(project.id));
  const match =
    listing.status === "ready" ? listing.boards.find((entry) => entry.folder === folder) : null;
  const reviewTemplate = match != null && match.ok ? match.board.reviewTemplate : undefined;
  const requiredLanes = useRequiredLanes(reviewTemplate, project.workspaceRoot);
  const { index, loaded } = useArtifacts();
  const { live, now } = useTicketPr(view);
  const evidence = view === null ? undefined : index.byTicket.get(view.ticket.key);
  // Only a pull request whose host reports no checks reads the file, so no other card polls it.
  const ciFile =
    live?.checksState === null && live.checks.length === 0
      ? evidenceFile(evidence, CI_LOCAL_FILE)
      : undefined;
  const ciLocal = useCiLocal(ciFile, live?.headSha ?? view?.ticket.headSha ?? null);
  const smoke = useTicketSmoke(view);
  const quality = useTicketQuality(
    view,
    checks.some((check) => check !== "blind"),
  );
  const blind = useTicketBlind(view, checks.includes("blind"));
  const supervised =
    view !== null &&
    (view.supervisor != null ||
      (view.ticket.threads?.some((entry) => entry.role === SUPERVISOR_ROLE) ?? false));
  const reviewEvidence = useTicketReviewEvidence(view, supervised && reviewEnabled);
  return useMemo(
    () =>
      view === null
        ? null
        : evaluateReadiness({
            ticket: view.ticket,
            tickets: tickets.map((entry) => entry.ticket),
            evidence: loaded ? (evidence ?? []).map((artifact) => artifact.path) : null,
            live,
            ciLocal,
            smoke,
            reviewEnabled,
            checks,
            quality,
            blind,
            supervised,
            reviewEvidence,
            requiredLanes,
            mergeOrderNote: mergeOrderNotes.get(view.ticket.key) ?? null,
            reviewRoles: REVIEW_ROLES,
            now,
          }),
    [
      view,
      tickets,
      evidence,
      loaded,
      live,
      ciLocal,
      smoke,
      reviewEnabled,
      checks,
      quality,
      blind,
      supervised,
      reviewEvidence,
      requiredLanes,
      mergeOrderNotes,
      now,
    ],
  );
}
