import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/**
 * Next actions: an agent ends its reply with a ```t3-actions fenced block of at most three
 * buttons that restate what the reply already proposes. Clients hide the block and show the
 * buttons instead. A `tier` says what a step is for; an answer or a choice has none.
 */
const NEXT_ACTIONS_FENCE = "t3-actions";
const MAX_NEXT_ACTIONS = 3;

const Label = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40));
const NonEmpty = Schema.String.check(Schema.isMinLength(1));

const PromptAction = Schema.Struct({ kind: Schema.Literal("prompt"), prompt: NonEmpty });
const OpenFileAction = Schema.Struct({
  kind: Schema.Literal("open_file"),
  path: NonEmpty,
  line: Schema.optionalKey(Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
});

export const NextAction = Schema.Struct({
  label: Label,
  action: Schema.Union([PromptAction, OpenFileAction]),
  risk: Schema.optionalKey(Schema.Literal("confirm")),
  tier: Schema.optionalKey(Schema.Literals(["consolidate", "close", "innovate"])),
});
export type NextAction = typeof NextAction.Type;

const KNOWN_KINDS: ReadonlySet<string> = new Set(["prompt", "open_file"]);
const decodeNextAction = Schema.decodeUnknownOption(NextAction);

// The opening fence must start a line; the block must be the last thing in the message.
const OPENING_FENCE = new RegExp(`(^|\\n)[ \\t]*\`\`\`${NEXT_ACTIONS_FENCE}[ \\t]*\\n`, "g");
const CLOSING_FENCE = /\n[ \t]*```[ \t]*$/;

export interface SplitNextActions {
  /** The message with the trailing block removed. */
  readonly text: string;
  /** Empty when there is no block, it is still streaming, or it is invalid. */
  readonly actions: ReadonlyArray<NextAction>;
}

function lastOpeningFence(text: string): { start: number; bodyStart: number } | null {
  let found: { start: number; bodyStart: number } | null = null;
  for (const match of text.matchAll(OPENING_FENCE)) {
    found = { start: match.index + match[1]!.length, bodyStart: match.index + match[0].length };
  }
  return found;
}

/** Only kinds this client knows are kept; any known action that fails validation voids the block. */
export function parseNextActions(json: string): ReadonlyArray<NextAction> | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (!Array.isArray(raw) || raw.length > MAX_NEXT_ACTIONS) return null;
  const actions: NextAction[] = [];
  for (const entry of raw) {
    const kind = (entry as { action?: { kind?: unknown } } | null)?.action?.kind;
    if (typeof kind === "string" && !KNOWN_KINDS.has(kind)) continue;
    const decoded = decodeNextAction(entry);
    if (Option.isNone(decoded)) return null;
    actions.push(decoded.value);
  }
  return actions;
}

/**
 * Splits a trailing next-actions block off an assistant message. While streaming, a block that
 * has started is hidden but not parsed, so half-written JSON never shows.
 */
export function splitNextActions(text: string, streaming: boolean): SplitNextActions {
  const fence = lastOpeningFence(text);
  if (fence === null) return { text, actions: [] };
  const rest = text.slice(fence.bodyStart).trimEnd();
  const closed = CLOSING_FENCE.exec(`\n${rest}`);
  const before = text.slice(0, fence.start).trimEnd();
  if (closed === null) {
    // An unclosed block is still being written, or the agent never closed it.
    return streaming ? { text: before, actions: [] } : { text, actions: [] };
  }
  const body = `\n${rest}`.slice(0, closed.index);
  // A closing fence in the middle means other content follows the block: not ours to hide.
  if (/\n[ \t]*```/.test(body)) return { text, actions: [] };
  if (streaming) return { text: before, actions: [] };
  return { text: before, actions: parseNextActions(body) ?? [] };
}
