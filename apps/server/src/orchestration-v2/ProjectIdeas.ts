import {
  IsoDateTime,
  MessageId,
  ProjectId,
  ThreadId,
  type OrchestrationV2ProjectIdeas,
} from "@t3tools/contracts";
import { splitNextActions } from "@t3tools/shared/nextActions";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

// Ideas are read back from the replies that proposed them, so nothing new is stored. Both
// bounds keep the scan short on the server's single synchronous SQLite connection.
const MESSAGE_SCAN_LIMIT = 20_000;
const REPLY_LIMIT = 200;
const IDEA_LIMIT = 50;

const PromptList = Schema.fromJsonString(Schema.Array(Schema.String));
const IdeaReplyRow = Schema.Struct({
  messageId: MessageId,
  threadId: ThreadId,
  createdAt: IsoDateTime,
  text: Schema.String,
});

/**
 * The `innovate` next actions agents proposed in a project's threads that nobody has sent yet,
 * newest first. An idea leaves the list once its prompt is sent in any thread of the project.
 */
export const listProjectIdeas = Effect.fn("ProjectIdeas.listProjectIdeas")(function* (input: {
  readonly sql: SqlClient.SqlClient;
  readonly projectId: ProjectId;
}) {
  const { sql } = input;
  const replies = yield* SqlSchema.findAll({
    Request: Schema.Struct({ projectId: ProjectId }),
    Result: IdeaReplyRow,
    execute: ({ projectId }) => sql`
      SELECT
        messages.message_id AS "messageId",
        messages.thread_id AS "threadId",
        messages.created_at AS "createdAt",
        json_extract(messages.payload_json, '$.text') AS text
      FROM orchestration_v2_projection_messages AS messages
      INNER JOIN orchestration_v2_projection_threads AS threads
        ON threads.thread_id = messages.thread_id
      WHERE threads.project_id = ${projectId}
        AND threads.deleted_at IS NULL
        AND messages.role = 'assistant'
        AND messages.rowid > (
          SELECT coalesce(max(rowid), 0) FROM orchestration_v2_projection_messages
        ) - ${MESSAGE_SCAN_LIMIT}
        AND instr(json_extract(messages.payload_json, '$.text'), '\`\`\`t3-actions') > 0
        AND instr(json_extract(messages.payload_json, '$.text'), '"innovate"') > 0
      ORDER BY messages.rowid DESC
      LIMIT ${REPLY_LIMIT}
    `,
  })({ projectId: input.projectId });

  const proposed = new Map<string, OrchestrationV2ProjectIdeas["ideas"][number]>();
  for (const reply of replies) {
    for (const action of splitNextActions(reply.text, false).actions) {
      if (action.tier !== "innovate" || action.action.kind !== "prompt") continue;
      const { prompt } = action.action;
      if (proposed.has(prompt)) continue;
      proposed.set(prompt, {
        threadId: reply.threadId,
        messageId: reply.messageId,
        createdAt: reply.createdAt,
        label: action.label,
        prompt,
      });
    }
  }
  if (proposed.size === 0) return { ideas: [] };

  const sent = yield* SqlSchema.findAll({
    Request: Schema.Struct({ projectId: ProjectId, prompts: PromptList }),
    Result: Schema.Struct({ text: Schema.String }),
    execute: ({ projectId, prompts }) => sql`
      SELECT DISTINCT json_extract(messages.payload_json, '$.text') AS text
      FROM orchestration_v2_projection_messages AS messages
      INNER JOIN orchestration_v2_projection_threads AS threads
        ON threads.thread_id = messages.thread_id
      WHERE threads.project_id = ${projectId}
        AND messages.role = 'user'
        AND json_extract(messages.payload_json, '$.text')
          IN (SELECT value FROM json_each(${prompts}))
    `,
  })({ projectId: input.projectId, prompts: [...proposed.keys()] });
  for (const { text } of sent) proposed.delete(text);

  return { ideas: [...proposed.values()].slice(0, IDEA_LIMIT) };
});
