// A synthetic board the size of a long-running one. It copies nothing from a real board.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export const FIXTURE = {
  tickets: 516,
  openTickets: 133,
  forYou: 591,
  folders: 8_300,
  files: 71_600,
  biggestTicketFiles: 13_900,
  cloudRuns: 7,
  extraBoards: 3,
};

const OPEN_STAGES = ["planned", "building", "reviewing", "verifying", "pr"];
const AT = "2026-01-01T00:00:00.000Z";
const filler = (length) => "Synthetic text for the benchmark. ".repeat(Math.ceil(length / 34));
const ticketKey = (index) => `P-${index + 1}`;

export const tickets = () =>
  Array.from({ length: FIXTURE.tickets }, (_, index) => {
    const open = index >= FIXTURE.tickets - FIXTURE.openTickets;
    return {
      key: ticketKey(index),
      title: `Synthetic ticket ${index + 1}`,
      stage: open ? OPEN_STAGES[index % OPEN_STAGES.length] : "merged",
      ...(open && index % 3 === 0
        ? { dependsOn: [ticketKey(index - 1), ticketKey(index - 200)] }
        : {}),
      playbook: "feature.md",
      steps: [{ text: "Build", state: "pending" }],
      summary: filler(300),
      description: filler(700),
    };
  });

/** Artifact paths under the board folder: one ticket holds the biggest share and the rest split what is left. */
export function artifactPaths() {
  const paths = [];
  const inFolders = (key, files, folders) => {
    for (let index = 0; index < files; index += 1) {
      const folder = index % folders;
      paths.push(`artifacts/${key}/run-${folder}/proof-${index}.${index % 4 ? "txt" : "png"}`);
    }
  };
  const rest = FIXTURE.tickets - 1;
  const perTicket = Math.floor((FIXTURE.files - FIXTURE.biggestTicketFiles) / rest);
  const foldersEach = Math.floor((FIXTURE.folders - FIXTURE.tickets - 300) / rest);
  inFolders(ticketKey(rest), FIXTURE.biggestTicketFiles, 300);
  for (let index = 0; index < rest; index += 1) {
    inFolders(ticketKey(index), perTicket, foldersEach);
  }
  return paths;
}

const forYouLines = () =>
  Array.from({ length: FIXTURE.forYou }, (_, index) =>
    JSON.stringify({
      id: `item-${index}`,
      kind: "question",
      title: `Synthetic item ${index}`,
      body: filler(200),
      status: index < FIXTURE.forYou - 2 ? "resolved" : "open",
      createdAt: AT,
    }),
  );

/** Seven running cloud runs, whose `doing` text the harness rewrites to stand in for agents changing status. */
export const cloudRuns = (round) =>
  Array.from({ length: FIXTURE.cloudRuns }, (_, index) => ({
    id: `run-${index}`,
    ticket: ticketKey(FIXTURE.tickets - 1 - index),
    role: "task",
    state: "running",
    session: `cse_perf${index}`,
    startedAt: AT,
    checkedAt: new Date().toISOString(),
    activeAt: new Date().toISOString(),
    doing: index === round % FIXTURE.cloudRuns ? `Step ${round}` : "Working",
  }));

const board = (folder, projectId, freeAgents) => ({
  id: `board-${folder}`,
  slug: folder,
  name: `Perf ${folder}`,
  projectId,
  orchestratorThreadId: null,
  createdAt: AT,
  archived: false,
  builderCap: 2,
  freeAgents,
});

const notes = [
  {
    id: "perf-note",
    title: "Perf note",
    asOf: AT,
    place: "canvas",
    frame: { x: 700, y: 40, width: 320, maxHeight: 200 },
    blocks: [{ type: "text", text: filler(400).slice(0, 480) }],
  },
];

/** Writes the project's boards under `root` and returns the big board's folder path. */
export function writeFixture(root, projectId, threadId) {
  const at = (folder, name) => NodePath.join(root, ".agentboard", folder, name);
  const write = (folder, name, text) => {
    NodeFS.mkdirSync(NodePath.dirname(at(folder, name)), { recursive: true });
    NodeFS.writeFileSync(at(folder, name), text);
  };
  for (let index = 0; index < FIXTURE.extraBoards; index += 1) {
    const folder = `side-${index + 1}`;
    write(folder, "board.json", JSON.stringify(board(folder, projectId, []), null, 2));
    write(folder, "tickets.json", JSON.stringify(tickets().slice(-20)));
  }
  write(
    "main",
    "board.json",
    JSON.stringify(board("main", projectId, [{ threadId, x: 1_030, y: 30 }]), null, 2),
  );
  write("main", "tickets.json", JSON.stringify(tickets()));
  write("main", "foryou.jsonl", `${forYouLines().join("\n")}\n`);
  write("main", "decisions.tsv", `time\tdecision\n${`${AT}\t${filler(200)}\n`.repeat(1_900)}`);
  write("main", "preferences.md", filler(300_000));
  write("main", "additions.json", JSON.stringify(notes));
  write("main", "cloud-runs.json", JSON.stringify(cloudRuns(0)));
  const made = new Set();
  for (const path of artifactPaths()) {
    const file = at("main", path);
    const folder = NodePath.dirname(file);
    if (!made.has(folder)) {
      NodeFS.mkdirSync(folder, { recursive: true });
      made.add(folder);
    }
    NodeFS.writeFileSync(file, "");
  }
  return at("main", "");
}
