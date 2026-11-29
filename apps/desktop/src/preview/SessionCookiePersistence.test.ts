import { describe, expect, it } from "vite-plus/test";
import type { Cookie } from "electron";

import { persistentCopyOf, SESSION_COOKIE_LIFETIME_SECONDS } from "./SessionCookiePersistence.ts";

const base: Cookie = {
  name: "sid",
  value: "abc",
  domain: ".example.com",
  hostOnly: false,
  path: "/app",
  secure: true,
  httpOnly: true,
  session: true,
  sameSite: "lax",
};

describe("persistentCopyOf", () => {
  it("gives a session cookie an expiry and keeps its attributes", () => {
    expect(persistentCopyOf(base, 1000)).toEqual({
      url: "https://example.com/app",
      name: "sid",
      value: "abc",
      domain: ".example.com",
      path: "/app",
      secure: true,
      httpOnly: true,
      sameSite: "lax",
      expirationDate: 1000 + SESSION_COOKIE_LIFETIME_SECONDS,
    });
  });

  it("omits the domain for host-only cookies", () => {
    const copy = persistentCopyOf({ ...base, hostOnly: true, domain: "example.com" }, 0);
    expect(copy).not.toHaveProperty("domain");
  });

  it("leaves cookies that already expire alone", () => {
    expect(persistentCopyOf({ ...base, session: false, expirationDate: 5 }, 0)).toBeUndefined();
  });
});
