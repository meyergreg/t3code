import { beforeEach, describe, expect, it } from "vite-plus/test";

import { captureLogin, loginFieldsFor, setFieldValue } from "./AutofillForms.ts";

// jsdom has no layout, so give every element a box the way a rendered page would.
beforeEach(() => {
  document.body.innerHTML = "";
  Element.prototype.getBoundingClientRect = () =>
    ({ width: 100, height: 20, top: 0, left: 0, right: 100, bottom: 20, x: 0, y: 0 }) as DOMRect;
});

const page = (html: string) => {
  document.body.innerHTML = html;
  return (selector: string) => document.querySelector<HTMLInputElement>(selector)!;
};

describe("loginFieldsFor", () => {
  it("pairs a password with the text field before it, from either field", () => {
    const $ = page(`<form><input id="u" type="email"><input id="p" type="password"></form>`);
    expect(loginFieldsFor($("#p"))).toEqual({ username: $("#u"), password: $("#p") });
    expect(loginFieldsFor($("#u"))).toEqual({ username: $("#u"), password: $("#p") });
  });

  it("prefers an autocomplete=username field over a nearer text field", () => {
    const $ = page(
      `<form><input id="u" autocomplete="username"><input id="x" type="text"><input id="p" type="password"></form>`,
    );
    expect(loginFieldsFor($("#p"))?.username).toBe($("#u"));
  });

  it("ignores sign-up and password-change forms", () => {
    const $ = page(
      `<form><input id="u"><input id="p" type="password"><input id="c" type="password"></form>`,
    );
    expect(loginFieldsFor($("#p"))).toBeNull();
    const $2 = page(
      `<form><input id="u"><input id="n" type="password" autocomplete="new-password"></form>`,
    );
    expect(loginFieldsFor($2("#n"))).toBeNull();
  });

  it("ignores fields that are not part of a sign-in", () => {
    const $ = page(`<form><input id="s" type="search"><input id="d" type="date"></form>`);
    expect(loginFieldsFor($("#s"))).toBeNull();
    expect(loginFieldsFor($("#d"))).toBeNull();
  });

  it("finds a form-less sign-in", () => {
    const $ = page(`<div><input id="u"><input id="p" type="password"></div>`);
    expect(loginFieldsFor($("#u"))?.password).toBe($("#p"));
  });
});

describe("setFieldValue", () => {
  it("sets the value and tells the page's listeners", () => {
    const $ = page(`<input id="u">`);
    const seen: string[] = [];
    for (const type of ["input", "change"]) $("#u").addEventListener(type, () => seen.push(type));
    setFieldValue($("#u"), "ada");
    expect($("#u").value).toBe("ada");
    expect(seen).toEqual(["input", "change"]);
  });
});

describe("captureLogin", () => {
  it("reads the typed username and password", () => {
    const $ = page(`<form><input id="u"><input id="p" type="password"></form>`);
    $("#u").value = " ada ";
    $("#p").value = "s3cret";
    expect(captureLogin($("#p"))).toEqual({ username: "ada", password: "s3cret" });
  });

  it("returns null when no password was typed", () => {
    const $ = page(`<form><input id="u"><input id="p" type="password"></form>`);
    $("#u").value = "ada";
    expect(captureLogin($("#p"))).toBeNull();
  });

  it("keeps the new password of a change form", () => {
    const $ = page(
      `<form><input id="u"><input id="o" type="password"><input id="n" type="password" autocomplete="new-password"></form>`,
    );
    $("#o").value = "old";
    $("#n").value = "new";
    expect(captureLogin($("#n"))?.password).toBe("new");
  });
});
