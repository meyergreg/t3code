import { describe, expect, it } from "vite-plus/test";

import { decideSave, isAutofillOrigin } from "./Autofill.ts";

describe("isAutofillOrigin", () => {
  it("allows https and loopback http only", () => {
    expect(isAutofillOrigin("https://example.test")).toBe(true);
    expect(isAutofillOrigin("http://localhost:3000")).toBe(true);
    expect(isAutofillOrigin("http://127.0.0.1:8080")).toBe(true);
    expect(isAutofillOrigin("http://example.test")).toBe(false);
    expect(isAutofillOrigin("file:///etc/passwd")).toBe(false);
    expect(isAutofillOrigin("null")).toBe(false);
  });
});

describe("decideSave", () => {
  const stored = [{ origin: "https://a.test", username: "ada", password: "one" }];
  it("saves a new username, updates a changed password, ignores a repeat", () => {
    expect(decideSave(stored, { username: "bob", password: "x" })).toBe("save");
    expect(decideSave(stored, { username: "ada", password: "two" })).toBe("update");
    expect(decideSave(stored, { username: "ada", password: "one" })).toBe("none");
  });
});
