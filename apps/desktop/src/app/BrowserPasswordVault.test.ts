import { describe, expect, it } from "@effect/vitest";

import { mergeLogins } from "./BrowserPasswordVault.ts";

const login = (origin: string, username: string, password: string) => ({
  origin,
  username,
  password,
});

describe("mergeLogins", () => {
  it("adds new logins and counts changed passwords as updates", () => {
    const existing = [
      login("https://a.test", "ada", "old"),
      login("https://b.test", "bob", "same"),
    ];
    const merged = mergeLogins(existing, [
      login("https://a.test", "ada", "new"),
      login("https://b.test", "bob", "same"),
      login("https://c.test", "cy", "fresh"),
    ]);
    expect(merged.added).toBe(1);
    expect(merged.updated).toBe(1);
    expect(merged.logins).toHaveLength(3);
    expect(merged.logins).toContainEqual(login("https://a.test", "ada", "new"));
  });

  it("keeps one login per origin and username", () => {
    const merged = mergeLogins(
      [],
      [login("https://a.test", "ada", "1"), login("https://a.test", "ada", "2")],
    );
    expect(merged.logins).toEqual([login("https://a.test", "ada", "2")]);
  });
});
