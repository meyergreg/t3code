import { ipcRenderer } from "electron";

import {
  captureLogin,
  loginFieldsFor,
  setFieldValue,
  type CapturedLogin,
} from "./AutofillForms.ts";
import {
  AUTOFILL_CAPTURE_CHANNEL,
  AUTOFILL_FILL_CHANNEL,
  AUTOFILL_QUERY_CHANNEL,
} from "./GuestProtocol.ts";

/**
 * Offers saved logins under a sign-in form's fields and reports submitted ones. It runs in the
 * preload's isolated world, so the page can neither read this menu nor call the channels. The
 * main process decides the origin from the sending frame and hands out a password only after a
 * click on the menu that the browser itself generated.
 */

const MENU_STYLE = `
  :host { all: initial; }
  .menu {
    position: fixed; z-index: 2147483647; box-sizing: border-box; min-width: 180px; max-width: 320px;
    padding: 4px; border-radius: 8px; font: 13px/1.3 system-ui, sans-serif;
    background: Canvas; color: CanvasText; border: 1px solid color-mix(in srgb, CanvasText 20%, transparent);
    box-shadow: 0 6px 24px rgb(0 0 0 / 0.25);
  }
  button {
    all: unset; display: block; box-sizing: border-box; width: 100%; padding: 6px 8px; border-radius: 5px;
    cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  button:hover, button:focus-visible { background: color-mix(in srgb, CanvasText 12%, transparent); }
`;

let menuHost: HTMLElement | null = null;
let lastQueryField: Element | null = null;

const hideMenu = () => {
  menuHost?.remove();
  menuHost = null;
};

const fillWith = async (field: HTMLInputElement, username: string) => {
  const fields = loginFieldsFor(field);
  const login: unknown = await ipcRenderer.invoke(AUTOFILL_FILL_CHANNEL, username);
  if (fields === null || typeof login !== "object" || login === null) return;
  const { username: savedUsername, password } = login as Partial<CapturedLogin>;
  if (typeof savedUsername !== "string" || typeof password !== "string") return;
  if (fields.username) setFieldValue(fields.username, savedUsername);
  setFieldValue(fields.password, password);
};

const showMenu = (field: HTMLInputElement, usernames: ReadonlyArray<string>) => {
  hideMenu();
  const host = document.createElement("div");
  // A closed root hides the menu's buttons from page scripts.
  const root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = MENU_STYLE;
  const menu = document.createElement("div");
  menu.className = "menu";
  const box = field.getBoundingClientRect();
  menu.style.left = `${Math.max(4, box.left)}px`;
  menu.style.top = `${box.bottom + 4}px`;
  menu.style.minWidth = `${Math.min(box.width, 320)}px`;
  for (const username of usernames) {
    const item = document.createElement("button");
    item.type = "button";
    item.textContent = username === "" ? location.hostname : username;
    // Keep focus in the field so the menu does not close before the click lands.
    item.addEventListener("mousedown", (event) => event.preventDefault());
    item.addEventListener("click", (event) => {
      // A script's `click()` is untrusted and never reaches the vault.
      if (!event.isTrusted) return;
      hideMenu();
      void fillWith(field, username).catch(() => undefined);
    });
    menu.append(item);
  }
  root.append(style, menu);
  document.documentElement.append(host);
  menuHost = host;
};

document.addEventListener(
  "focusin",
  (event) => {
    const field = event.target;
    // Only a person focusing a field raises the menu; a page cannot summon it with focus().
    if (!event.isTrusted || loginFieldsFor(field as Element) === null) {
      if (menuHost !== null && !(event.target instanceof HTMLInputElement)) hideMenu();
      return;
    }
    const input = field as HTMLInputElement;
    lastQueryField = input;
    void ipcRenderer
      .invoke(AUTOFILL_QUERY_CHANNEL)
      .then((usernames: unknown) => {
        if (lastQueryField !== input || document.activeElement !== input) return;
        if (!Array.isArray(usernames) || usernames.length === 0) return;
        showMenu(
          input,
          usernames.filter((name): name is string => typeof name === "string"),
        );
      })
      .catch(() => undefined);
  },
  true,
);

for (const type of ["focusout", "scroll", "resize"] as const) {
  window.addEventListener(type, () => hideMenu(), true);
}
document.addEventListener(
  "keydown",
  (event) => {
    if (event.key === "Escape") hideMenu();
  },
  true,
);

let lastReported = "";
const report = (source: Element | null) => {
  const login = captureLogin(source);
  if (login === null) return;
  // A click and the submit it triggers describe one sign-in.
  const key = `${login.username}\u0000${login.password}`;
  if (key === lastReported) return;
  lastReported = key;
  setTimeout(() => {
    lastReported = "";
  }, 1000);
  ipcRenderer.send(AUTOFILL_CAPTURE_CHANNEL, login);
};

document.addEventListener(
  "submit",
  (event) => {
    if (event.isTrusted) report(event.target as Element);
  },
  true,
);
document.addEventListener(
  "click",
  (event) => {
    const target = event.target;
    if (!event.isTrusted || !(target instanceof Element)) return;
    const button = target.closest("button, input[type=submit]");
    // Single-page apps sign in without a submit event; a click on a button inside the form stands in.
    if (button !== null) report(button);
  },
  true,
);
document.addEventListener(
  "keydown",
  (event) => {
    if (event.isTrusted && event.key === "Enter" && event.target instanceof HTMLInputElement) {
      report(event.target);
    }
  },
  true,
);
