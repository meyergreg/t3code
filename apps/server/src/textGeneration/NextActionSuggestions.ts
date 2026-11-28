import {
  MessageId,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2NextActionSuggestions,
} from "@t3tools/contracts";
import type { ProviderTextGeneration } from "@t3tools/provider-core/server/textGeneration";
import { splitNextActions } from "@t3tools/shared/nextActions";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

// Every suggestion is a paid model call, so short replies get none and long ones are cut.
const MIN_REPLY_CHARS = 600;
const MAX_REPLY_CHARS = 12_000;
const CACHE_LIMIT = 500;
const MODEL = "claude-haiku-5-5";
const NONE: OrchestrationV2NextActionSuggestions = { actions: [] };

type Generate = NonNullable<ProviderTextGeneration["generateNextActions"]>;
type Suggestion = Effect.Effect<OrchestrationV2NextActionSuggestions>;

/**
 * Next steps for a reply that ended without its own, written by a small Claude model. Each reply
 * is asked about once per server run: viewers share the call, and a failure is not retried.
 */
export function makeNextActionSuggestions() {
  const cache = new Map<MessageId, Suggestion>();

  return Effect.fn("NextActionSuggestions.suggest")(function* (input: {
    readonly sql: SqlClient.SqlClient;
    readonly generate: Generate | undefined;
    readonly threadId: ThreadId;
    readonly messageId: MessageId;
    readonly cwd: string;
  }) {
    const { sql, generate } = input;
    const cached = cache.get(input.messageId);
    if (cached !== undefined) return yield* cached;
    if (generate === undefined) return NONE;

    const rows = yield* SqlSchema.findAll({
      Request: Schema.Struct({ threadId: ThreadId, messageId: MessageId }),
      Result: Schema.Struct({ text: Schema.String }),
      execute: (request) => sql`
        SELECT json_extract(payload_json, '$.text') AS text
        FROM orchestration_v2_projection_messages
        WHERE message_id = ${request.messageId}
          AND thread_id = ${request.threadId}
          AND role = 'assistant'
          AND coalesce(json_extract(payload_json, '$.streaming'), 0) = 0
      `,
    })({ threadId: input.threadId, messageId: input.messageId });
    const reply = rows[0] === undefined ? null : splitNextActions(rows[0].text, false);
    if (reply === null || reply.actions.length > 0 || reply.text.length < MIN_REPLY_CHARS) {
      return NONE;
    }

    const suggestion = yield* Effect.cached(
      generate({
        cwd: input.cwd,
        // The end of a long report holds what is still open.
        reply: reply.text.slice(-MAX_REPLY_CHARS),
        modelSelection: {
          instanceId: ProviderInstanceId.make("claudeAgent"),
          model: MODEL,
          options: [{ id: "effort", value: "low" }],
        },
      }).pipe(
        Effect.map(({ actions }) => ({
          actions: actions.slice(0, 3).map((action) => ({
            label: action.label.trim().slice(0, 40),
            prompt: action.prompt.trim(),
            tier: action.tier,
            confirm: action.risk === "confirm",
          })),
        })),
        Effect.map(({ actions }) => ({
          actions: actions.filter((action) => action.label !== "" && action.prompt !== ""),
        })),
        Effect.tapError((error) => Effect.logWarning("next action suggestions failed", { error })),
        Effect.orElseSucceed(() => NONE),
      ),
    );
    // Another viewer may have started the call while this one read the reply.
    const shared = cache.get(input.messageId) ?? suggestion;
    cache.set(input.messageId, shared);
    if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
    return yield* shared;
  });
}
