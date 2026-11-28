import { describe, expect, it } from "vite-plus/test";

import { parseNextActions, splitNextActions } from "./nextActions.ts";

const block = (json: string) => `\`\`\`t3-actions\n${json}\n\`\`\``;
const prompt = (label: string, text = label) =>
  ({ label, action: { kind: "prompt", prompt: text } }) as const;

describe("splitNextActions", () => {
  it("removes a trailing block and returns its actions", () => {
    const json = JSON.stringify([
      prompt("Implémenter"),
      { label: "Ouvrir", action: { kind: "open_file", path: "src/a.ts", line: 4 } },
    ]);
    const result = splitNextActions(`Voici le plan.\n\n${block(json)}\n`, false);
    expect(result.text).toBe("Voici le plan.");
    expect(result.actions).toEqual([
      prompt("Implémenter"),
      { label: "Ouvrir", action: { kind: "open_file", path: "src/a.ts", line: 4 } },
    ]);
  });

  it("keeps the tier of a step and rejects one it does not define", () => {
    const tiered = { ...prompt("Relire"), tier: "consolidate" };
    expect(parseNextActions(JSON.stringify([tiered]))).toEqual([tiered]);
    expect(parseNextActions(JSON.stringify([{ ...prompt("Relire"), tier: "other" }]))).toBeNull();
  });

  it("leaves messages without a block untouched", () => {
    const text = "Rien à proposer.\n\n```ts\nconst a = 1;\n```";
    expect(splitNextActions(text, false)).toEqual({ text, actions: [] });
  });

  it("hides a block that is still streaming without parsing it", () => {
    const result = splitNextActions('Texte.\n\n```t3-actions\n[{"label": "Impl', true);
    expect(result).toEqual({ text: "Texte.", actions: [] });
  });

  it("hides a closed block while streaming, then parses it once complete", () => {
    const text = `Texte.\n\n${block(JSON.stringify([prompt("Go")]))}`;
    expect(splitNextActions(text, true)).toEqual({ text: "Texte.", actions: [] });
    expect(splitNextActions(text, false).actions).toEqual([prompt("Go")]);
  });

  it("hides an invalid block without showing buttons", () => {
    for (const json of [
      "{not json",
      JSON.stringify([prompt("a"), prompt("b"), prompt("c"), prompt("d")]),
      JSON.stringify([prompt("")]),
      JSON.stringify([{ label: "x", action: { kind: "open_file", path: "a", line: 0 } }]),
    ]) {
      expect(splitNextActions(`Texte.\n\n${block(json)}`, false)).toEqual({
        text: "Texte.",
        actions: [],
      });
    }
  });

  it("keeps a block that is not at the end of the message", () => {
    const text = `${block(JSON.stringify([prompt("Go")]))}\n\nSuite du texte.\n\n\`\`\`sh\nls\n\`\`\``;
    expect(splitNextActions(text, false)).toEqual({ text, actions: [] });
  });

  it("shows an unclosed block as text once the message is complete", () => {
    const text = "Texte.\n\n```t3-actions\n[]";
    expect(splitNextActions(text, false)).toEqual({ text, actions: [] });
  });

  it("uses the last block when there are several", () => {
    const text = `${block(JSON.stringify([prompt("Ancien")]))}\n\n${block(JSON.stringify([prompt("Nouveau")]))}`;
    expect(splitNextActions(text, false).actions).toEqual([prompt("Nouveau")]);
  });
});

describe("parseNextActions", () => {
  it("drops kinds this client does not know and keeps the rest", () => {
    const json = JSON.stringify([
      { label: "Plus tard", action: { kind: "open_diff", turn: 3 } },
      { ...prompt("Commit"), risk: "confirm" },
    ]);
    expect(parseNextActions(json)).toEqual([{ ...prompt("Commit"), risk: "confirm" }]);
  });

  it("accepts an empty list", () => {
    expect(parseNextActions("[]")).toEqual([]);
  });

  it("rejects labels over 40 characters", () => {
    expect(parseNextActions(JSON.stringify([prompt("x".repeat(41))]))).toBeNull();
  });
});
