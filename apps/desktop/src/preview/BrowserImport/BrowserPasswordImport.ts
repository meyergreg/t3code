import type {
  BrowserImportResult,
  DesktopPreviewImportPasswordsInputSchema,
} from "@t3tools/contracts";
import type * as Schema from "effect/Schema";

type PasswordImportInput = Schema.Schema.Type<typeof DesktopPreviewImportPasswordsInputSchema>;
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { ChildProcessSpawner } from "effect/process";

import * as BrowserPasswordVault from "../../app/BrowserPasswordVault.ts";
import * as DesktopManagedPolicy from "../../app/DesktopManagedPolicy.ts";
import {
  BrowserImportFailedError,
  BrowserImportPolicyError,
  checkBrowserImportPolicy,
  unavailableReason,
} from "./BrowserImport.ts";
import { readChromiumPasswords } from "./ChromiumPasswords.ts";
import { BROWSER_IMPORT_SOURCES, listSourceProfiles, sourcePathContext } from "./Sources.ts";

/** Copies the passwords a Chromium browser saved into the app's own encrypted vault. */
export class BrowserPasswordImport extends Context.Service<
  BrowserPasswordImport,
  {
    readonly importPasswords: (
      input: PasswordImportInput,
    ) => Effect.Effect<BrowserImportResult, BrowserImportFailedError | BrowserImportPolicyError>;
  }
>()("@t3tools/desktop/preview/BrowserImport/BrowserPasswordImport") {}

/** @public */
export const make = Effect.gen(function* BrowserPasswordImportMake() {
  const vault = yield* BrowserPasswordVault.BrowserPasswordVault;
  const managedPolicy = yield* DesktopManagedPolicy.DesktopManagedPolicy;
  const platform = yield* HostProcess.Platform;
  const platformServices = yield* Effect.context<
    FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
  >();
  const pathContext = yield* sourcePathContext;

  const importPasswords = Effect.fn("BrowserPasswordImport.importPasswords")(function* (
    input: PasswordImportInput,
  ) {
    // Saved passwords are at least as sensitive as cookies, so the same policy switch gates both.
    yield* checkBrowserImportPolicy(managedPolicy.read);
    const fail = (sourceId: string, reason: BrowserImportFailedError["reason"], cause?: unknown) =>
      new BrowserImportFailedError({ sourceId, reason, ...(cause === undefined ? {} : { cause }) });

    const definition = BROWSER_IMPORT_SOURCES.find((candidate) => candidate.id === input.sourceId);
    if (definition === undefined) return yield* fail(input.sourceId, "unknownSource");
    if (definition.engine !== "chromium") return yield* fail(definition.id, "passwordsUnsupported");

    const blocked = yield* unavailableReason(definition, pathContext).pipe(
      Effect.provide(platformServices),
    );
    if (blocked !== undefined) return yield* fail(definition.id, blocked);

    // Only profiles the source lists are allowed, which keeps the path inside the browser's data.
    const profiles = yield* listSourceProfiles(definition, pathContext).pipe(
      Effect.provide(platformServices),
    );
    const profile = profiles.find(
      (candidate) => candidate.directory === input.sourceProfileDirectory,
    );
    const userDataDirectory = definition.userDataDirectory(pathContext);
    if (profile === undefined || userDataDirectory === undefined) {
      return yield* fail(definition.id, "unknownSourceProfile");
    }
    const profilePath = pathContext.path.isAbsolute(profile.directory)
      ? profile.directory
      : pathContext.path.join(userDataDirectory, profile.directory);
    const loginDatabasePath = pathContext.path.join(profilePath, "Login Data");
    const exists = yield* FileSystem.FileSystem.pipe(
      Effect.flatMap((fileSystem) => fileSystem.exists(loginDatabasePath)),
      Effect.orElseSucceed(() => false),
      Effect.provide(platformServices),
    );
    if (!exists) return yield* fail(definition.id, "readFailed");

    const read = yield* readChromiumPasswords({
      loginDatabasePath,
      cookieDatabasePath: loginDatabasePath,
      keychainService: definition.keychainService,
      keychainAccount: definition.keychainAccount,
      linuxSecretApplication: definition.linuxSecretApplication,
      ...(platform === "win32"
        ? { windowsLocalStatePath: pathContext.path.join(userDataDirectory, "Local State") }
        : {}),
      platform,
    }).pipe(
      Effect.scoped,
      Effect.provide(platformServices),
      Effect.mapError((cause) => fail(definition.id, cause.reason, cause)),
    );

    const saved = yield* vault
      .saveMany(read.logins)
      .pipe(Effect.mapError((cause) => fail(definition.id, "vaultUnavailable", cause)));
    return {
      imported: saved.added + saved.updated,
      skipped: read.undecryptable,
      skippedDomains: read.undecryptableHosts.slice(0, 20),
    } satisfies BrowserImportResult;
  });

  return BrowserPasswordImport.of({ importPasswords });
});

export const layer = Layer.effect(BrowserPasswordImport, make);
