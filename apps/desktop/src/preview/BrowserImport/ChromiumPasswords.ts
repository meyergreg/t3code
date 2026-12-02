import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import { ChildProcessSpawner } from "effect/process";

import {
  decryptChromiumValue,
  resolveSourceKeys,
  type ChromiumCookieSource,
} from "./ChromiumCookies.ts";
import { snapshotCookieDatabase } from "./CookieDatabase.ts";
import { ChromiumKeyFailure, type ChromiumKeyMaterial } from "./ChromiumKeys.ts";

export class ChromiumPasswordReadError extends Schema.TaggedError<ChromiumPasswordReadError>()(
  "ChromiumPasswordReadError",
  {
    reason: ChromiumKeyFailure,
    loginDatabasePath: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Could not read Chromium saved passwords at ${this.loginDatabasePath}: ${this.reason}.`;
  }
}

export interface ImportedLogin {
  /** `scheme://host[:port]`, the unit a browser matches saved logins against. */
  readonly origin: string;
  readonly username: string;
  readonly password: string;
}

export interface LoginReadResult {
  readonly logins: ReadonlyArray<ImportedLogin>;
  readonly undecryptable: number;
  readonly undecryptableHosts: ReadonlyArray<string>;
}

const LoginRow = Schema.Struct({
  origin_url: Schema.String,
  username_value: Schema.String,
  password_value: Schema.Uint8Array,
});
const decodeLoginRows = Schema.decodeUnknownEffect(Schema.Array(LoginRow));

/** Only web origins can be matched to a page; Android app logins and malformed rows are skipped. */
export const webOrigin = (rawUrl: string): string | undefined => {
  try {
    const url = new URL(rawUrl);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : undefined;
  } catch {
    return undefined;
  }
};

export const readChromiumLoginDatabase = Effect.fn("ChromiumPasswords.readLoginDatabase")(
  function* (snapshotPath: string, keys: ChromiumKeyMaterial, platform: NodeJS.Platform) {
    const rows = yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const tables =
        yield* sql`select 1 from sqlite_master where type = 'table' and name = 'logins'`;
      if (tables.length === 0) return [];
      // Rows the user chose never to save ("never for this site") carry no password.
      return yield* decodeLoginRows(
        yield* sql`select origin_url, username_value, password_value from logins
                   where blacklisted_by_user = 0 and length(password_value) > 0`,
      );
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: snapshotPath, readonly: true })));

    const logins: ImportedLogin[] = [];
    let undecryptable = 0;
    const undecryptableHosts = new Set<string>();
    for (const row of rows) {
      const origin = webOrigin(row.origin_url);
      if (origin === undefined) continue;
      // Saved passwords are not bound to a domain the way cookies are, so use a schema before v24.
      const password = decryptChromiumValue(row.password_value, keys, "", 23, platform);
      if (password === null) {
        undecryptable += 1;
        undecryptableHosts.add(new URL(origin).hostname);
        continue;
      }
      logins.push({ origin, username: row.username_value, password });
    }
    return {
      logins,
      undecryptable,
      undecryptableHosts: [...undecryptableHosts],
    } satisfies LoginReadResult;
  },
);

export const readChromiumPasswords = Effect.fn("ChromiumPasswords.readChromiumPasswords")(
  function* (
    source: ChromiumCookieSource & { readonly loginDatabasePath: string },
  ): Effect.fn.Return<
    LoginReadResult,
    ChromiumPasswordReadError,
    FileSystem.FileSystem | Path.Path | Scope.Scope | ChildProcessSpawner.ChildProcessSpawner
  > {
    const fail = (reason: ChromiumPasswordReadError["reason"], cause: unknown) =>
      new ChromiumPasswordReadError({
        reason,
        loginDatabasePath: source.loginDatabasePath,
        cause,
      });
    const keys = yield* resolveSourceKeys(source).pipe(
      Effect.mapError((cause) => fail(cause.reason, cause)),
    );
    const snapshotPath = yield* snapshotCookieDatabase(
      source.loginDatabasePath,
      "t3code-password-import-",
    ).pipe(Effect.mapError((cause) => fail("readFailed", cause)));
    return yield* readChromiumLoginDatabase(snapshotPath, keys, source.platform).pipe(
      Effect.mapError((cause) => fail("readFailed", cause)),
    );
  },
);
