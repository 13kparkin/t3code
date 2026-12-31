import { describe, expect, it } from "vite-plus/test";

import {
  type ArtifactIndex,
  type ArtifactRef,
  boardFiles,
  classifyArtifact,
  evidenceFile,
  folderView,
  indexArtifacts,
  KIND_LABEL,
  parseReadme,
} from "./artifact";

describe("classifyArtifact", () => {
  // Every path is from a real run's evidence layout, under the store folder.
  const cases = [
    ["artifacts/XEO-3366/01-discovery.txt", "proof", "XEO-3366"],
    ["artifacts/XEO-3366/README.txt", "report", "XEO-3366"],
    ["artifacts/XEO-3366/smoke-main.sh", "script", "XEO-3366"],
    ["artifacts/XEO-3371/head-a6c729bc45/presence-timeRange84.png", "screenshot", "XEO-3371"],
    [
      "artifacts/XEO-3378/pr-screenshots/01-consent-page-after-navigation-302.png",
      "screenshot",
      "XEO-3378",
    ],
    ["artifacts/XEO-3378/fixture.mts", "script", "XEO-3378"],
    ["artifacts/XEO-3377/fix4/diff.patch", "diff", "XEO-3377"],
    ["artifacts/XEO-3377/claude-code-protocol-probe.jsonl", "proof", "XEO-3377"],
    ["artifacts/T-272/demo.mp4", "video", "T-272"],
    ["artifacts/T-272/recording.webm", "video", "T-272"],
    ["artifacts/T-272/clip.mov", "video", "T-272"],
    ["artifacts/T-272/capture.mkv", "video", "T-272"],
    ["artifacts/RESUME-xeo-3330.md", "report", null],
    ["review/XEO-3366/round-1.md", "review", "XEO-3366"],
    ["inbox/XEO-3378-handoff.md", "brief", null],
    ["design.md", "design", null],
  ] as const;

  it.each(cases)(
    "Given %s, when it is classified, then it is a %s for %s",
    (path, kind, ticketKey) => {
      expect(classifyArtifact(path)).toMatchObject({ path, kind, ticketKey });
    },
  );

  it("Given the store's own files, when they are classified, then none is an artifact", () => {
    for (const path of [
      "board.json",
      "tickets.json",
      "foryou.jsonl",
      "gates.md",
      "roles/task.md",
    ]) {
      expect(classifyArtifact(path)).toBeNull();
    }
  });

  it("Given a root decisions file, when it is classified, then it is decisions for the orchestrator", () => {
    expect(classifyArtifact("decisions.tsv")).toMatchObject({ kind: "decisions", ticketKey: null });
  });

  it("Given a video artifact kind, then its label is Video", () => {
    expect(KIND_LABEL.video).toBe("Video");
  });

  it("Given a file named like an object member, when it is classified, then it is a plain proof", () => {
    expect(classifyArtifact("artifacts/XEO-3366/constructor")).toMatchObject({ kind: "proof" });
  });
});

describe("indexArtifacts", () => {
  const index = (paths: ReadonlyArray<string>, previous: ArtifactIndex<ArtifactRef> | null) => {
    const work = indexArtifacts(paths, previous, (ref) => ref);
    let step = work.next();
    while (step.done !== true) step = work.next();
    return step.value;
  };
  const paths = [
    "artifacts/HOTFIX-9/c.txt",
    "artifacts/T-1/Smoke.txt",
    "artifacts/T-1/b/smoke.txt",
    "artifacts/T-1/a/smoke.txt",
    "artifacts/T-2/d.txt",
    "design.md",
  ];

  it("Given files for a known ticket, a stray key, and the board, when they are grouped, then only the known ticket keeps its own", () => {
    const { byTicket, ...rest } = index(paths, null);
    expect(byTicket.get("T-1")?.map((ref) => ref.path)).toEqual([
      "artifacts/T-1/a/smoke.txt",
      "artifacts/T-1/b/smoke.txt",
      "artifacts/T-1/Smoke.txt",
    ]);
    // The gate reads the first match, so byte order would pick another ticket file here.
    expect(evidenceFile(byTicket.get("T-1"), "smoke.txt")?.path).toBe("artifacts/T-1/a/smoke.txt");
    expect(
      boardFiles({ byTicket, ...rest }, new Set(["T-1", "T-2"])).map((ref) => ref.path),
    ).toEqual(["design.md", "artifacts/HOTFIX-9/c.txt"]);
  });

  it("Given a later listing, when one ticket gains or loses a file, then only that ticket's list is new", () => {
    const first = index(paths, null);
    expect(index(paths.toReversed(), first)).toBe(first);

    const gained = index([...paths, "artifacts/T-2/e.txt"], first);
    expect(gained.byTicket.get("T-1")).toBe(first.byTicket.get("T-1"));
    expect(gained.byTicket.get("T-2")?.map((ref) => ref.name)).toEqual(["d.txt", "e.txt"]);

    const swapped = index(
      paths.map((path) => path.replace("T-1/b/", "T-1/z/")),
      first,
    );
    expect(swapped.byTicket.get("T-1")?.map((ref) => ref.path)).toContain(
      "artifacts/T-1/z/smoke.txt",
    );
    expect(swapped.byTicket.get("T-2")).toBe(first.byTicket.get("T-2"));
  });
});

describe("evidenceFile", () => {
  it("Given a cloud run's copy that sorts before the ticket's own smoke.txt, when the gate looks it up, then the ticket's own file wins", () => {
    const listed = [
      "artifacts/T-1/cloud/T-1-verifier-1/files/smoke.txt",
      "artifacts/T-1/smoke.txt",
    ];
    const artifacts = listed.flatMap((path) => classifyArtifact(path) ?? []);
    expect(evidenceFile(artifacts, "smoke.txt")?.path).toBe("artifacts/T-1/smoke.txt");
  });
});

describe("folderView", () => {
  const paths = [
    "design.md",
    "artifacts/board/shot.png",
    "artifacts/board/runs/log.txt",
    "artifacts/calls/c1/transcript.md",
  ].map((path) => ({ path }));
  it.each([
    ["the board folder", "", ["design.md"], [["artifacts", 3]]],
    [
      "artifacts",
      "artifacts",
      [],
      [
        ["artifacts/board", 2],
        ["artifacts/calls", 1],
      ],
    ],
    [
      "artifacts/board",
      "artifacts/board",
      ["artifacts/board/shot.png"],
      [["artifacts/board/runs", 1]],
    ],
    ["a folder with nothing under it", "notes", [], []],
  ] as const)(
    "Given %s, then it lists its own files and its folders with their file counts",
    (_name, folder, files, folders) => {
      const view = folderView(paths, folder);
      expect(view.files.map((file) => file.path)).toEqual(files);
      expect(view.folders.map((entry) => [entry.path, entry.count])).toEqual(folders);
    },
  );
});

describe("parseReadme", () => {
  it("Given files with indented descriptions, when it is parsed, then each file carries its description", () => {
    const text = [
      "XEO-3375 smoke evidence (list_brands, 2026-11-17)",
      "",
      "list-brands-outcomes.json",
      "  Output of a throwaway script.",
      "  Users: member and admin.",
      "",
      "  What it proves: the tool lists one row per brand.",
      "",
      "Not covered: no transport exists yet.",
    ].join("\n");
    expect(parseReadme(text)).toEqual([
      {
        file: "list-brands-outcomes.json",
        proves:
          "Output of a throwaway script. Users: member and admin. What it proves: the tool lists one row per brand.",
      },
    ]);
  });

  it("Given files with the description after two spaces, when it is parsed, then paths and descriptions split", () => {
    const text = [
      "Client: Claude Code's metadata document.",
      "run.sh                       The script that produced files 01-08.",
      "pr-screenshots/01-consent-page.png  Consent page after the 302.",
      "transport-probe.txt, vercel-edge-header-check.json   Earlier probes.",
    ].join("\n");
    expect(parseReadme(text)).toEqual([
      { file: "run.sh", proves: "The script that produced files 01-08." },
      { file: "pr-screenshots/01-consent-page.png", proves: "Consent page after the 302." },
    ]);
  });

  it("Given a file with no description, when it is parsed, then it is listed with an empty one", () => {
    expect(parseReadme("notes.txt\n")).toEqual([{ file: "notes.txt", proves: "" }]);
  });
});
