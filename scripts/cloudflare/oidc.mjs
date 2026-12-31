import { isDeepStrictEqual, TextDecoder } from "node:util";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join, isAbsolute } from "node:path";
import { tmpdir } from "node:os";
import { tsImport } from "tsx/esm/api";
import { readPrivateFile, parseJson } from "../oidc/rp-config.mjs";
function checkRp(rp, issuer, client, logoutEnabled) {
  const expected = {
    issuer: issuer.value,
    clientId: client.clientId,
    resourceAudience: client.resourceAudience,
    resourceOrigin: client.resourceOrigin,
    logoutEnabled,
    ...(client.redirectUris.length === 1 && rp?.redirectUri !== undefined
      ? { redirectUri: client.redirectUri }
      : { redirectUris: client.redirectUris }),
    ...(client.postLogoutRedirectUris.length === 1 &&
    rp?.postLogoutRedirectUri !== undefined
      ? { postLogoutRedirectUri: client.postLogoutRedirectUris[0] }
      : { postLogoutRedirectUris: client.postLogoutRedirectUris }),
  };
  if (!isDeepStrictEqual(expected, rp)) {
    throw new Error("RP registration mismatch");
  }
}
function unchanged(old, next, entry) {
  if (!next) {
    return false;
  }
  const expected = { ...old };
  if (entry?.allowPolicyChange === true) {
    for (const k of ["browserContinuation", "sessionPolicy", "defaultMaxAge"]) {
      expected[k] = next[k];
    }
  }
  if (entry?.allowCallbackChange === true) {
    for (const k of ["redirectUri", "redirectUris", "postLogoutRedirectUris"]) {
      expected[k] = next[k];
    }
  }
  return isDeepStrictEqual(expected, { ...next });
}
/** 配備前にもOP本体と同じ登録・鍵の検証を使い、秘密を引数/設定varへ展開しない。 */
export async function readOidcDeployment(
  config,
  clientPath,
  keysPath,
  manifestPath,
  previousClientPath,
  previousKeysPath,
  logoutEnabled = false,
) {
  if (
    clientPath === undefined &&
    keysPath === undefined &&
    manifestPath === undefined &&
    previousClientPath === undefined &&
    !logoutEnabled &&
    previousKeysPath === undefined
  ) {
    return undefined;
  }
  if (typeof clientPath !== "string" || typeof keysPath !== "string") {
    throw new Error("Both OIDC private files are required");
  }
  const decode = async (path) =>
    new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      await readPrivateFile(path),
    );
  const client = await decode(clientPath),
    keys = await decode(keysPath);
  const { SecretOidcProviderSettings } = await tsImport(
    "../../backend/src/adapter/outbound/configuration/oidc-provider-settings.ts",
    import.meta.url,
  );
  const validate = async (registration, signing) =>
    new SecretOidcProviderSettings({
      PUBLIC_ORIGIN: config.publicOrigin,
      OIDC_ENABLED: "true",
      OIDC_CONFIG: registration,
      OIDC_SIGNING_KEYS: signing,
    }).load();
  const result = await validate(client, keys);
  if (result.kind !== "configured") {
    throw new Error("Invalid OIDC registration or signing keys");
  }
  const compare =
    JSON.parse(client).version === 2 ||
    previousClientPath !== undefined ||
    previousKeysPath !== undefined;
  if (compare && (!manifestPath || !previousClientPath || !previousKeysPath)) {
    throw new Error("Manifest and previous settings required");
  }
  if (logoutEnabled && (!manifestPath || !result.registry.supportsLogout())) {
    throw new Error("RP registration mismatch");
  }
  if (!manifestPath && result.registry.single()?.browserContinuation) {
    throw new Error("Manifest required for continuation");
  }
  if (manifestPath !== undefined) {
    if (!isAbsolute(manifestPath)) {
      throw new Error("Absolute manifest path required");
    }
    const manifest = parseJson(await readPrivateFile(manifestPath));
    const { registry, issuer } = result;
    if (
      !manifest ||
      typeof manifest !== "object" ||
      Array.isArray(manifest) ||
      Object.keys(manifest).length !== registry.bindings.length ||
      !registry.bindings.every((b) => Object.hasOwn(manifest, b.clientId))
    ) {
      throw new Error("Manifest must match every registration");
    }
    if (compare) {
      const previousKeys = await decode(previousKeysPath);
      const previous = await validate(
        await decode(previousClientPath),
        previousKeys,
      );
      if (
        previous.kind !== "configured" ||
        !isDeepStrictEqual(JSON.parse(previousKeys), JSON.parse(keys))
      ) {
        throw new Error("Previous registration or signing keys changed");
      }
      for (const { clientId } of previous.registry.bindings) {
        if (
          !unchanged(
            previous.registry.find(clientId),
            registry.find(clientId),
            manifest[clientId],
          )
        ) {
          throw new Error("Existing registration changed or removed");
        }
      }
    }
    const { CryptoAuthTokens } = await tsImport(
      "../../backend/src/adapter/outbound/crypto/auth-tokens.ts",
      import.meta.url,
    );
    for (const { clientId } of registry.bindings) {
      const entry = manifest[clientId];
      if (
        !entry ||
        typeof entry !== "object" ||
        !Object.keys(entry).every(
          (k) =>
            ["settingsFile", "secretFile"].includes(k) ||
            (["allowPolicyChange", "allowCallbackChange"].includes(k) &&
              typeof entry[k] === "boolean"),
        ) ||
        !isAbsolute(entry.settingsFile) ||
        !isAbsolute(entry.secretFile)
      ) {
        throw new Error("Invalid RP manifest entry");
      }
      const registration = registry.find(clientId);
      checkRp(
        parseJson(await readPrivateFile(entry.settingsFile)),
        issuer,
        registration,
        logoutEnabled,
      );
      const secret = await readPrivateFile(entry.secretFile, 43);
      if (
        new CryptoAuthTokens().hash(secret.toString("utf8")) !==
        registration.clientSecretHash
      ) {
        throw new Error("RP secret mismatch");
      }
    }
  }
  return Object.freeze({ OIDC_CONFIG: client, OIDC_SIGNING_KEYS: keys });
}
export async function withOidcSecrets(value, operation) {
  if (!value) {
    return operation(undefined);
  }
  const directory = await mkdtemp(join(tmpdir(), "bansho-oidc-upload-"));
  try {
    const file = join(directory, "secrets.json");
    await writeFile(file, JSON.stringify(value), { mode: 0o600 });
    return await operation(file);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
