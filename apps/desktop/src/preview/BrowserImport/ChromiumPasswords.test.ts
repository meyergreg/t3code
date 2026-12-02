// @effect-diagnostics nodeBuiltinImport:off - Encrypts fixtures with the same
// OSCrypt primitives the module under test decrypts.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as NodeCrypto from "node:crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as SqlClient from "effect/sql/SqlClient";

import { readChromiumLoginDatabase, webOrigin } from "./ChromiumPasswords.ts";

const key = Buffer.alloc(16, 7);
const encryptV10 = (value: string): Uint8Array => {
  const cipher = NodeCrypto.createCipheriv("aes-128-cbc", key, Buffer.alloc(16, 0x20));
  return Buffer.concat([Buffer.from("v10"), cipher.update(value), cipher.final()]);
};

describe("webOrigin", () => {
  it("keeps web origins and drops everything else", () => {
    expect(webOrigin("https://example.test/login?next=1")).toBe("https://example.test");
    expect(webOrigin("http://localhost:3000/")).toBe("http://localhost:3000");
    expect(webOrigin("android://hash@com.example.app/")).toBeUndefined();
    expect(webOrigin("not a url")).toBeUndefined();
  });
});

describe("readChromiumLoginDatabase", () => {
  it.effect("decrypts saved logins and skips blocked, empty and foreign rows", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "login-fixture-" });
      const filename = `${directory}/Login Data`;
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`create table logins (origin_url text, username_value text,
          password_value blob, blacklisted_by_user integer)`;
        const insert = (url: string, user: string, password: Uint8Array, blocked = 0) =>
          sql`insert into logins values (${url}, ${user}, ${password}, ${blocked})`;
        yield* insert("https://example.test/login", "ada", encryptV10("s3cret"));
        yield* insert("https://never.test/", "", encryptV10("x"), 1);
        yield* insert("https://empty.test/", "bob", new Uint8Array());
        yield* insert("android://hash@com.example.app/", "cy", encryptV10("y"));
        yield* insert("https://broken.test/", "dee", Buffer.from("v10garbage-bytes!!"));
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename })));

      const result = yield* readChromiumLoginDatabase(filename, { cbcV10: key }, "darwin");

      expect(result.logins).toEqual([
        { origin: "https://example.test", username: "ada", password: "s3cret" },
      ]);
      expect(result.undecryptable).toBe(1);
      expect(result.undecryptableHosts).toEqual(["broken.test"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
