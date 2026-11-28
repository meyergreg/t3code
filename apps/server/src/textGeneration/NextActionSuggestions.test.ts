import { assert, it } from "@effect/vitest";
import { MessageId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { makeNextActionSuggestions } from "./NextActionSuggestions.ts";

const threadId = ThreadId.make("thread:suggest");

it.effect("asks once per long reply that has no buttons of its own", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const long = "J'ai corrigé le formulaire. ".repeat(40);
    const own = `${long}\n\n\`\`\`t3-actions\n[{"label":"Go","action":{"kind":"prompt","prompt":"Go."}}]\n\`\`\``;
    yield* Effect.forEach(
      [
        ["long", long],
        ["short", "C'est fait."],
        ["own", own],
      ] as const,
      ([id, text]) => sql`
        INSERT INTO orchestration_v2_projection_messages
          (message_id, thread_id, role, streaming, created_at, updated_at, payload_json)
        VALUES (${id}, ${threadId}, 'assistant', 0, '2026-11-28', '2026-11-28',
          json_object('text', ${text}, 'streaming', json('false')))
      `,
      { discard: true },
    );
    let calls = 0;
    const suggest = makeNextActionSuggestions();
    const ask = (id: string) =>
      suggest({
        sql,
        threadId,
        messageId: MessageId.make(id),
        cwd: "/tmp",
        generate: () =>
          Effect.sync(() => {
            calls += 1;
            return {
              actions: [
                { label: "Tester sur mobile", prompt: "Teste.", tier: "close", risk: "none" },
              ],
            };
          }),
      });

    const expected = {
      actions: [
        { label: "Tester sur mobile", prompt: "Teste.", tier: "close" as const, confirm: false },
      ],
    };
    assert.deepEqual(yield* ask("long"), expected);
    assert.deepEqual(yield* ask("long"), expected);
    assert.deepEqual(yield* ask("short"), { actions: [] });
    assert.deepEqual(yield* ask("own"), { actions: [] });
    assert.equal(calls, 1);
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);
