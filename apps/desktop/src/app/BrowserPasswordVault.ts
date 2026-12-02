import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ElectronSafeStorage from "../electron/ElectronSafeStorage.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";

export const SavedLogin = Schema.Struct({
  origin: Schema.String,
  username: Schema.String,
  password: Schema.String,
});
export type SavedLogin = typeof SavedLogin.Type;

const VaultDocument = Schema.Struct({
  version: Schema.Literal(1),
  /** Base64 of `safeStorage.encryptString(JSON.stringify(logins))`. */
  encryptedLogins: Schema.String,
});
const VaultDocumentJson = Schema.fromJsonString(VaultDocument);
const LoginsJson = Schema.fromJsonString(Schema.Array(SavedLogin));

const decodeVaultDocument = Schema.decodeEffect(VaultDocumentJson);
const encodeVaultDocument = Schema.encodeEffect(VaultDocumentJson);
const decodeLogins = Schema.decodeEffect(LoginsJson);
const encodeLogins = Schema.encodeEffect(LoginsJson);

export class BrowserPasswordVaultError extends Schema.TaggedError<BrowserPasswordVaultError>()(
  "BrowserPasswordVaultError",
  {
    operation: Schema.Literals(["check-encryption", "read", "decrypt", "encrypt", "write"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `The saved-password vault failed during ${this.operation}.`;
  }
}

/** One login per origin and username; the newest password wins. */
export const mergeLogins = (
  existing: ReadonlyArray<SavedLogin>,
  incoming: ReadonlyArray<SavedLogin>,
): {
  readonly logins: ReadonlyArray<SavedLogin>;
  readonly added: number;
  readonly updated: number;
} => {
  const byKey = new Map(existing.map((login) => [`${login.origin}\u0000${login.username}`, login]));
  let added = 0;
  let updated = 0;
  for (const login of incoming) {
    const key = `${login.origin}\u0000${login.username}`;
    const previous = byKey.get(key);
    if (previous === undefined) added += 1;
    else if (previous.password !== login.password) updated += 1;
    byKey.set(key, login);
  }
  return { logins: [...byKey.values()], added, updated };
};

/**
 * Saved web logins shared by every project and profile on this machine. Passwords are
 * encrypted with the OS keychain through `safeStorage` and never leave the main process.
 */
export class BrowserPasswordVault extends Context.Service<
  BrowserPasswordVault,
  {
    readonly saveMany: (
      logins: ReadonlyArray<SavedLogin>,
    ) => Effect.Effect<
      { readonly added: number; readonly updated: number },
      BrowserPasswordVaultError
    >;
    /** Origins and usernames only, safe to show in a settings list. */
    readonly list: Effect.Effect<
      ReadonlyArray<Pick<SavedLogin, "origin" | "username">>,
      BrowserPasswordVaultError
    >;
    /** Logins to offer on a page; call only from the main process. */
    readonly lookup: (
      origin: string,
    ) => Effect.Effect<ReadonlyArray<SavedLogin>, BrowserPasswordVaultError>;
  }
>()("@t3tools/desktop/app/BrowserPasswordVault") {}

/** @public */
export const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const safeStorage = yield* ElectronSafeStorage.ElectronSafeStorage;
  const vaultPath = path.join(environment.stateDir, "browser-passwords.json");
  const writeLock = yield* Semaphore.make(1);
  const failure = (operation: BrowserPasswordVaultError["operation"]) => (cause: unknown) =>
    new BrowserPasswordVaultError({ operation, cause });

  const readAll = Effect.gen(function* () {
    const raw = yield* fileSystem
      .readFileString(vaultPath)
      .pipe(
        Effect.catch((error) =>
          error.reason._tag === "NotFound"
            ? Effect.succeed<string | null>(null)
            : Effect.fail(failure("read")(error)),
        ),
      );
    if (raw === null) return [] as ReadonlyArray<SavedLogin>;
    const document = yield* decodeVaultDocument(raw).pipe(Effect.mapError(failure("read")));
    const bytes = yield* Effect.fromResult(Base64.decode(document.encryptedLogins)).pipe(
      Effect.mapError(failure("decrypt")),
    );
    const json = yield* safeStorage.decryptString(bytes).pipe(Effect.mapError(failure("decrypt")));
    return yield* decodeLogins(json).pipe(Effect.mapError(failure("decrypt")));
  });

  const writeAll = Effect.fn("BrowserPasswordVault.writeAll")(
    function* (logins: ReadonlyArray<SavedLogin>) {
      const available = yield* safeStorage.isEncryptionAvailable.pipe(
        Effect.mapError(failure("check-encryption")),
      );
      if (!available) return yield* failure("check-encryption")(undefined);
      const json = yield* encodeLogins(logins).pipe(Effect.mapError(failure("encrypt")));
      const encrypted = yield* safeStorage
        .encryptString(json)
        .pipe(Effect.mapError(failure("encrypt")));
      const contents = yield* encodeVaultDocument({
        version: 1,
        encryptedLogins: Base64.encode(encrypted),
      }).pipe(Effect.mapError(failure("encrypt")));
      const temp = `${vaultPath}.${process.pid}.tmp`;
      yield* fileSystem.makeDirectory(path.dirname(vaultPath), { recursive: true });
      yield* fileSystem.writeFileString(temp, contents, { mode: 0o600 });
      yield* fileSystem.rename(temp, vaultPath);
    },
    Effect.mapError(failure("write")),
  );

  return BrowserPasswordVault.of({
    saveMany: (incoming) =>
      writeLock.withPermits(1)(
        Effect.gen(function* () {
          const { logins, added, updated } = mergeLogins(yield* readAll, incoming);
          if (added + updated > 0) yield* writeAll(logins);
          return { added, updated };
        }),
      ),
    list: readAll.pipe(
      Effect.map((logins) => logins.map(({ origin, username }) => ({ origin, username }))),
    ),
    lookup: (origin) =>
      readAll.pipe(Effect.map((logins) => logins.filter((login) => login.origin === origin))),
  });
});

export const layer = Layer.effect(BrowserPasswordVault, make);
