// @effect-diagnostics globalTimers:off - Prompts settle inside IPC handlers, outside an Effect runtime.
import type { WebContents, WebFrameMain } from "electron";
import { BrowserWindow, dialog } from "electron";
import { msg } from "gt-i18n";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as BrowserPasswordVault from "../app/BrowserPasswordVault.ts";
import { m } from "../i18n/messages.ts";
import {
  AUTOFILL_CAPTURE_CHANNEL,
  AUTOFILL_FILL_CHANNEL,
  AUTOFILL_QUERY_CHANNEL,
} from "./GuestProtocol.ts";

const MAX_USERNAME_LENGTH = 1024;
const MAX_PASSWORD_LENGTH = 4096;
/** How long a submitted login waits for the page to navigate before the prompt appears anyway. */
const SAVE_PROMPT_DELAY_MS = 2000;

/** Saved logins are offered over https, or over http only to a page on this machine. */
export const isAutofillOrigin = (origin: string): boolean => {
  try {
    const url = new URL(origin);
    if (url.protocol === "https:") return true;
    return (
      url.protocol === "http:" &&
      (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]")
    );
  } catch {
    return false;
  }
};

export type SaveDecision = "none" | "save" | "update";

/** Whether a submitted login is new, a changed password, or already stored. */
export const decideSave = (
  stored: ReadonlyArray<BrowserPasswordVault.SavedLogin>,
  captured: { readonly username: string; readonly password: string },
): SaveDecision => {
  const existing = stored.find((login) => login.username === captured.username);
  if (existing === undefined) return "save";
  return existing.password === captured.password ? "none" : "update";
};

const isShortString = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length <= max;

export class PreviewAutofill extends Context.Service<
  PreviewAutofill,
  {
    /** Serves saved logins to a guest and offers to save new ones; returns the detach function. */
    readonly attachGuest: (guest: WebContents) => () => void;
  }
>()("@t3tools/desktop/preview/Autofill/PreviewAutofill") {}

/** @public */
export const make = Effect.gen(function* PreviewAutofillMake() {
  const vault = yield* BrowserPasswordVault.BrowserPasswordVault;
  const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());

  return PreviewAutofill.of({
    attachGuest: (guest) => {
      // Only the main frame runs the preload, and a private profile never stores or offers logins.
      const trustedOrigin = (frame: WebFrameMain | null | undefined): string | undefined => {
        if (!frame || frame !== guest.mainFrame || frame.isDestroyed()) return undefined;
        if (guest.session.storagePath === null) return undefined;
        const origin = frame.origin;
        return isAutofillOrigin(origin) ? origin : undefined;
      };
      const lookup = (origin: string) =>
        runPromise(vault.lookup(origin).pipe(Effect.orElseSucceed(() => [] as const)));

      const dismissed = new Set<string>();
      let pendingTimer: ReturnType<typeof setTimeout> | undefined;
      let cancelPending = () => {};

      const offerToSave = async (
        origin: string,
        captured: { readonly username: string; readonly password: string },
      ) => {
        const key = `${origin}\u0000${captured.username}\u0000${captured.password}`;
        if (dismissed.has(key) || guest.isDestroyed()) return;
        const decision = decideSave(await lookup(origin), captured);
        if (decision === "none") return;
        const host = guest.hostWebContents
          ? BrowserWindow.fromWebContents(guest.hostWebContents)
          : null;
        if (!host || host.isDestroyed()) return;
        const who = captured.username === "" ? origin : captured.username;
        const { response } = await dialog.showMessageBox(host, {
          type: "question",
          buttons: [
            decision === "update" ? m(msg("Update password")) : m(msg("Save password")),
            m(msg("Not now")),
          ],
          defaultId: 0,
          cancelId: 1,
          message:
            decision === "update"
              ? m(msg("Update the saved password for {who}?"), { who })
              : m(msg("Save the password for {who}?"), { who }),
          detail: m(
            msg("It will be stored encrypted and offered the next time you sign in to {origin}."),
            {
              origin,
            },
          ),
        });
        dismissed.add(key);
        if (response !== 0) return;
        await runPromise(
          vault
            .saveMany([{ origin, username: captured.username, password: captured.password }])
            .pipe(Effect.ignore),
        );
      };

      const onQuery = async (
        event: Electron.IpcMainInvokeEvent,
      ): Promise<ReadonlyArray<string>> => {
        const origin = trustedOrigin(event.senderFrame);
        if (origin === undefined) return [];
        return (await lookup(origin)).map((login) => login.username);
      };

      const onFill = async (
        event: Electron.IpcMainInvokeEvent,
        username: unknown,
      ): Promise<{ readonly username: string; readonly password: string } | null> => {
        const origin = trustedOrigin(event.senderFrame);
        if (origin === undefined || !isShortString(username, MAX_USERNAME_LENGTH)) return null;
        if (!guest.isFocused()) return null;
        const match = (await lookup(origin)).find((login) => login.username === username);
        // The page may have navigated while the vault was read.
        if (match === undefined || trustedOrigin(event.senderFrame) !== origin) return null;
        return { username: match.username, password: match.password };
      };

      const onCapture = (event: Electron.IpcMainEvent, payload: unknown) => {
        const origin = trustedOrigin(event.senderFrame);
        if (origin === undefined || typeof payload !== "object" || payload === null) return;
        const { username, password } = payload as { username?: unknown; password?: unknown };
        if (
          !isShortString(username, MAX_USERNAME_LENGTH) ||
          !isShortString(password, MAX_PASSWORD_LENGTH) ||
          password === ""
        ) {
          return;
        }
        cancelPending();
        // Wait for the sign-in to go somewhere so a rejected password is less likely to be offered.
        const run = () => {
          cancelPending();
          void offerToSave(origin, { username, password }).catch(() => undefined);
        };
        guest.once("did-navigate", run);
        guest.once("did-navigate-in-page", run);
        pendingTimer = setTimeout(run, SAVE_PROMPT_DELAY_MS);
        cancelPending = () => {
          clearTimeout(pendingTimer);
          guest.off("did-navigate", run);
          guest.off("did-navigate-in-page", run);
          cancelPending = () => {};
        };
      };

      const detach = () => {
        cancelPending();
        guest.ipc.removeHandler(AUTOFILL_QUERY_CHANNEL);
        guest.ipc.removeHandler(AUTOFILL_FILL_CHANNEL);
        guest.ipc.off(AUTOFILL_CAPTURE_CHANNEL, onCapture);
      };
      detach();
      guest.ipc.handle(AUTOFILL_QUERY_CHANNEL, (event) => onQuery(event));
      guest.ipc.handle(AUTOFILL_FILL_CHANNEL, (event, username: unknown) =>
        onFill(event, username),
      );
      guest.ipc.on(AUTOFILL_CAPTURE_CHANNEL, onCapture);
      return detach;
    },
  });
});

export const layer = Layer.effect(PreviewAutofill, make);
