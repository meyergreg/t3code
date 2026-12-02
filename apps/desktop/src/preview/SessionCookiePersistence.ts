import type { Cookie, Session } from "electron";

/** Chromium drops cookies without an expiry on quit; keep them like a browser that restores its session. */
export const SESSION_COOKIE_LIFETIME_SECONDS = 30 * 24 * 60 * 60;

type CookieStore = Pick<Session["cookies"], "set" | "flushStore">;

const cookieUrl = (cookie: Cookie): string => {
  const host = (cookie.domain ?? "").replace(/^\./, "");
  return `${cookie.secure === true ? "https" : "http"}://${host}${cookie.path ?? "/"}`;
};

/** The persistent copy of a session cookie, or undefined when it already has an expiry. */
export const persistentCopyOf = (cookie: Cookie, nowSeconds: number) => {
  if (cookie.session !== true || cookie.domain === undefined || cookie.domain === "") {
    return undefined;
  }
  return {
    url: cookieUrl(cookie),
    name: cookie.name,
    value: cookie.value,
    // Electron widens a supplied domain; leave it out for host-only cookies.
    ...(cookie.hostOnly === true ? {} : { domain: cookie.domain }),
    path: cookie.path ?? "/",
    secure: cookie.secure ?? false,
    httpOnly: cookie.httpOnly ?? false,
    sameSite: cookie.sameSite,
    expirationDate: nowSeconds + SESSION_COOKIE_LIFETIME_SECONDS,
  };
};

/**
 * Rewrites every session cookie a site sets into a cookie that survives restarts.
 * The rewritten cookie is no longer a session cookie, so it cannot trigger itself again.
 */
export const persistSessionCookies = (browserSession: {
  readonly cookies: CookieStore & Pick<Session["cookies"], "on">;
}): void => {
  browserSession.cookies.on("changed", (_event, cookie, _cause, removed) => {
    if (removed) return;
    const copy = persistentCopyOf(cookie, Date.now() / 1000);
    if (copy === undefined) return;
    void browserSession.cookies.set(copy).then(
      () => browserSession.cookies.flushStore(),
      () => undefined,
    );
  });
};
