import { RegistryContext } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { AtomRegistry } from "effect/reactivity";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

import { engineBridge } from "../connection/bridge";
import { agentSkillsAtom } from "./skills";

vi.stubGlobal("localStorage", { getItem: () => null });

const { useComposerSlash } = await import("./useComposerSlash");

const project: EnvironmentProject = {
  environmentId: EnvironmentId.make("e"),
  id: ProjectId.make("p"),
  title: "Project",
  workspaceRoot: "/p",
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-12-31T00:00:00.000Z",
  updatedAt: "2026-12-31T00:00:00.000Z",
};

const skillFile = (name: string) =>
  `\u001e/p/.agents/skills/${name}/SKILL.md\n---\nname: ${name}\ndescription: d\n---\n`;

it("lists skills again once each time the slash menu opens, and keeps the last list when that fails", async () => {
  const listSkills = vi
    .spyOn(engineBridge, "listAgentSkills")
    .mockResolvedValue(skillFile("first"));
  const registry = AtomRegistry.make();
  const skills = agentSkillsAtom("/p");
  registry.mount(skills);
  const names = () => registry.get(skills).map((skill) => skill.name);

  let draft = "";
  let closedFor: string | null = null;
  const type = (value: string) => {
    let edit = (_value: string, _at: number): void => undefined;
    const Probe = () => {
      ({ edit } = useComposerSlash({
        project,
        provider: undefined,
        draft,
        cursor: draft.length,
        closedFor,
        setClosedFor: (next) => {
          closedFor = next;
        },
        canFresh: false,
        setDraft: (next) => {
          draft = next;
        },
        setCursor: () => undefined,
        onAction: () => undefined,
        textareaRef: { current: null },
      }));
      return null;
    };
    renderToStaticMarkup(
      createElement(RegistryContext.Provider, { value: registry }, createElement(Probe)),
    );
    edit(value, value.length);
  };

  await vi.waitFor(() => expect(names()).toEqual(["first"]));
  const before = registry.get(skills);
  type("/");
  expect(listSkills).toHaveBeenCalledTimes(2);
  type("/r");
  type("/re");
  expect(listSkills).toHaveBeenCalledTimes(2);
  await listSkills.mock.results[1]?.value;
  expect(registry.get(skills)).toBe(before);

  type("");
  listSkills.mockRejectedValueOnce(new Error("timed out"));
  type("/");
  expect(listSkills).toHaveBeenCalledTimes(3);
  await expect(listSkills.mock.results[2]?.value).rejects.toThrow("timed out");
  expect(names()).toEqual(["first"]);

  closedFor = draft;
  listSkills.mockResolvedValue(skillFile("added"));
  type("/a");
  expect(listSkills).toHaveBeenCalledTimes(4);
  await vi.waitFor(() => expect(names()).toEqual(["added"]));
  registry.dispose();
});
