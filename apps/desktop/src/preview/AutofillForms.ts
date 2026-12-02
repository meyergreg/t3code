/** Finds login fields and fills them. Pure DOM helpers, so the preload and its tests share them. */

const USERNAME_TYPES = new Set(["", "text", "email", "tel"]);

export interface LoginFields {
  readonly username: HTMLInputElement | null;
  readonly password: HTMLInputElement;
}

const isVisible = (element: HTMLElement): boolean => {
  const box = element.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return false;
  const style = getComputedStyle(element);
  return style.visibility !== "hidden" && style.display !== "none";
};

const isEditable = (input: HTMLInputElement): boolean => !input.disabled && !input.readOnly;

/** A password box a person signs in with; new-password fields belong to sign-up and change forms. */
const isLoginPasswordField = (input: Element | null): input is HTMLInputElement =>
  input instanceof HTMLInputElement &&
  input.type === "password" &&
  isEditable(input) &&
  !input.autocomplete.includes("new-password") &&
  isVisible(input);

const scopeOf = (password: HTMLInputElement): ParentNode => password.form ?? document;

/** The password field of the sign-in form that `field` belongs to, if it is one. */
export const loginFieldsFor = (field: Element | null): LoginFields | null => {
  if (!(field instanceof HTMLInputElement)) return null;
  const password = isLoginPasswordField(field) ? field : passwordNear(field);
  if (password === null) return null;
  // Two visible password boxes mean a sign-up or password-change form.
  const visible = [...scopeOf(password).querySelectorAll("input[type=password]")].filter(
    (candidate) => candidate instanceof HTMLInputElement && isVisible(candidate),
  );
  if (visible.length > 1) return null;
  return { username: usernameBefore(password), password };
};

const passwordNear = (field: HTMLInputElement): HTMLInputElement | null => {
  if (!USERNAME_TYPES.has(field.type) || !isEditable(field)) return null;
  const scope: ParentNode = field.form ?? document;
  for (const candidate of scope.querySelectorAll("input[type=password]")) {
    if (
      isLoginPasswordField(candidate) &&
      field.compareDocumentPosition(candidate) & Node.DOCUMENT_POSITION_FOLLOWING &&
      usernameBefore(candidate) === field
    ) {
      return candidate;
    }
  }
  return null;
};

/** The closest text-like input before the password field, preferring one marked as a username. */
const usernameBefore = (password: HTMLInputElement): HTMLInputElement | null => {
  let closest: HTMLInputElement | null = null;
  for (const candidate of scopeOf(password).querySelectorAll("input")) {
    if (candidate === password) break;
    if (
      !USERNAME_TYPES.has(candidate.type) ||
      !isEditable(candidate) ||
      !isVisible(candidate) ||
      candidate.autocomplete.includes("one-time-code")
    ) {
      continue;
    }
    if (candidate.autocomplete.includes("username")) return candidate;
    closest = candidate;
  }
  return closest;
};

/** Sets a value the way typing does, so frameworks that track input events see it. */
export const setFieldValue = (input: HTMLInputElement, value: string): void => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (setter === undefined) input.value = value;
  else setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
};

export interface CapturedLogin {
  readonly username: string;
  readonly password: string;
}

/** What a person just submitted, or null when nothing worth saving was typed. */
export const captureLogin = (source: Element | null): CapturedLogin | null => {
  const scope: ParentNode =
    source instanceof HTMLElement ? (source.closest("form") ?? document) : document;
  const passwords = [...scope.querySelectorAll("input[type=password]")].filter(
    (candidate): candidate is HTMLInputElement =>
      candidate instanceof HTMLInputElement && candidate.value !== "",
  );
  // A sign-up or change form's new-password box holds the password to remember.
  const password =
    passwords.find((candidate) => candidate.autocomplete.includes("new-password")) ?? passwords[0];
  if (password === undefined) return null;
  return {
    username: usernameBefore(password)?.value.trim() ?? "",
    password: password.value,
  };
};
