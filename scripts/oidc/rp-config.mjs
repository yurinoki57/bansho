import { constants } from "node:fs";
import { open, readFile } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { createHash } from "node:crypto";
import https from "node:https";
import { fileURLToPath } from "node:url";
import { TextDecoder } from "node:util";
import { requirePrivatePath } from "../cloudflare/config.mjs";
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const KEYS = [
  "version",
  "mode",
  "issuer",
  "resourceOrigin",
  "clientId",
  "resourceAudience",
  "listenPort",
  "bridgeOrigin",
  "clientSecretFile",
  "cookieSecretFile",
  "providerCaFile",
];
const identifier = /^[A-Za-z0-9_-]{1,64}$/u;
export function isLoopback(url) {
  return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}
export function validateRpConfig(value) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== KEYS.length ||
    !KEYS.every((key) => Object.hasOwn(value, key)) ||
    value.version !== 1 ||
    !["bridge", "direct"].includes(value.mode) ||
    typeof value.clientId !== "string" ||
    !identifier.test(value.clientId) ||
    typeof value.resourceAudience !== "string" ||
    !identifier.test(value.resourceAudience) ||
    !Number.isInteger(value.listenPort) ||
    value.listenPort < 1024 ||
    value.listenPort > 65535
  ) {
    throw new Error("Invalid RP configuration");
  }
  const origins = [value.issuer, value.resourceOrigin, value.bridgeOrigin].map(
    (text) => {
      if (typeof text !== "string") {
        throw new Error("Invalid RP origin");
      }
      const url = new URL(text);
      if (
        url.protocol !== "https:" ||
        url.origin !== text ||
        /[;\s'"\\]/u.test(text)
      ) {
        throw new Error("Invalid RP origin");
      }
      return url;
    },
  );
  if (
    new Set(origins.map((url) => url.origin)).size !== 3 ||
    !isLoopback(origins[2]) ||
    !origins[2].port ||
    (value.mode === "direct" && !origins.slice(0, 2).every(isLoopback))
  ) {
    throw new Error("Invalid RP endpoint boundary");
  }
  for (const key of [
    "clientSecretFile",
    "cookieSecretFile",
    "providerCaFile",
  ]) {
    if (
      typeof value[key] !== "string" ||
      !isAbsolute(value[key]) ||
      /[\r\n\0]/u.test(value[key])
    ) {
      throw new Error("Invalid RP file path");
    }
  }
  if (value.clientSecretFile === value.cookieSecretFile) {
    throw new Error("RP secrets must be independent");
  }
  return Object.freeze({ ...value });
}
export async function readPrivateFile(path, maxBytes = 32768) {
  await requirePrivatePath(path, ROOT);
  const handle = await open(
    resolve(path),
    constants.O_RDONLY | constants.O_NOFOLLOW,
  );
  try {
    const stat = await handle.stat();
    if (
      !stat.isFile() ||
      stat.uid !== process.getuid?.() ||
      (stat.mode & 0o077) !== 0 ||
      stat.size > maxBytes
    ) {
      throw new Error("Invalid private RP file");
    }
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}
export async function readRpConfig(path) {
  const config = validateRpConfig(parseJson(await readPrivateFile(path)));
  const first = await readPrivateFile(config.clientSecretFile, 128),
    second = await readPrivateFile(config.cookieSecretFile, 128);
  const canonical = (bytes) =>
    bytes.length === 43 &&
    /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/u.test(bytes.toString("utf8"));
  if (!canonical(first) || !canonical(second) || first.equals(second)) {
    throw new Error("Invalid or reused RP secrets");
  }
  await readPrivateFile(config.providerCaFile);
  return config;
}
export function renderRpConfig(c) {
  const values = {
    provider: "oidc",
    client_id: c.clientId,
    client_secret_file: c.clientSecretFile,
    cookie_secret_file: c.cookieSecretFile,
    provider_ca_files: [c.providerCaFile],
    use_system_trust_store: false,
    oidc_issuer_url: c.issuer,
    redirect_url: c.resourceOrigin + "/oauth2/callback",
    http_address: "127.0.0.1:" + c.listenPort,
    upstreams: ["static://202"],
    scope: "openid profile",
    code_challenge_method: "S256",
    oidc_email_claim: "sub",
    email_domains: ["*"],
    oidc_enabled_signing_algs: ["RS256"],
    show_debug_on_error: false,
    ssl_insecure_skip_verify: false,
    insecure_oidc_skip_nonce: false,
    insecure_oidc_skip_issuer_verification: false,
    insecure_oidc_allow_unverified_email: false,
    skip_claims_from_profile_url: false,
    cookie_name: "__Host-bansho_rp",
    cookie_path: "/",
    cookie_secure: true,
    cookie_httponly: true,
    cookie_samesite: "lax",
    cookie_expire: "12h",
    cookie_refresh: "0",
    cookie_csrf_per_request: true,
    cookie_csrf_per_request_limit: 7,
    cookie_csrf_expire: "10m",
    session_store_type: "cookie",
    reverse_proxy: true,
    skip_provider_button: true,
    pass_access_token: true,
    set_xauthrequest: true,
    pass_basic_auth: false,
    pass_user_headers: false,
    pass_authorization_header: false,
    set_authorization_header: false,
    skip_jwt_bearer_tokens: false,
    whitelist_domains: [],
    request_logging: false,
    auth_logging: false,
    standard_logging: false,
  };
  if (c.mode === "bridge") {
    Object.assign(values, {
      skip_oidc_discovery: true,
      login_url: c.issuer + "/oidc/authorize",
      redeem_url: c.bridgeOrigin + "/oidc/token",
      oidc_jwks_url: c.bridgeOrigin + "/oidc/jwks",
      profile_url: c.bridgeOrigin + "/oidc/userinfo",
    });
  }
  return (
    Object.entries(values)
      .map(([key, value]) => key + " = " + JSON.stringify(value))
      .join("\n") + "\n"
  );
}
export function parseJson(bytes) {
  const text = new TextDecoder("utf-8", {
      fatal: true,
      ignoreBOM: true,
    }).decode(bytes),
    value = JSON.parse(text),
    objects = [];
  for (const match of text.matchAll(/"(?:\\.|[^"\\])*"|[{}]/gu)) {
    const token = match[0];
    if (token === "{") {
      objects.push(new Set());
    } else if (token === "}") {
      objects.pop();
    } else if (/^\s*:/u.test(text.slice(match.index + token.length))) {
      const key = JSON.parse(token),
        keys = objects.at(-1);
      if (!keys || keys.has(key)) {
        throw new Error("Duplicate RP JSON field");
      }
      keys.add(key);
    }
  }
  return value;
}
export function validateMetadata(c, data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Invalid OP metadata");
  }
  const paths = {
    issuer: "",
    authorization_endpoint: "/oidc/authorize",
    token_endpoint: "/oidc/token",
    jwks_uri: "/oidc/jwks",
    userinfo_endpoint: "/oidc/userinfo",
    introspection_endpoint: "/oidc/introspect",
  };
  if (
    !Object.entries(paths).every(([key, path]) => data[key] === c.issuer + path)
  ) {
    throw new Error("OP metadata endpoint mismatch");
  }
  const expected = {
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    response_modes_supported: ["query", "form_post"],
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: ["RS256"],
    token_endpoint_auth_methods_supported: ["client_secret_basic"],
    introspection_endpoint_auth_methods_supported: ["client_secret_basic"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: ["openid", "profile"],
  };
  if (
    !Object.entries(expected).every(
      ([key, list]) =>
        Array.isArray(data[key]) &&
        data[key].length === list.length &&
        list.every((item) => data[key].includes(item)) &&
        new Set(data[key]).size === list.length,
    ) ||
    data.authorization_response_iss_parameter_supported !== true
  ) {
    throw new Error("OP metadata capability mismatch");
  }
  return true;
}
export async function preflightRp(c) {
  const ca = await readPrivateFile(c.providerCaFile);
  const bytes = await new Promise((resolve, reject) => {
    const request = https.get(
      (c.mode === "bridge" ? c.bridgeOrigin : c.issuer) +
        "/.well-known/openid-configuration",
      {
        ca,
        rejectUnauthorized: true,
        signal: AbortSignal.timeout(5000),
        family: 4,
        headers: { Accept: "application/json" },
      },
      (response) => {
        const type = response.headers["content-type"];
        if (
          response.statusCode !== 200 ||
          typeof type !== "string" ||
          !/^application\/json(?:;\s*charset=utf-8)?$/iu.test(type)
        ) {
          response.resume();
          reject(new Error("OP metadata unavailable"));
          return;
        }
        const chunks = [];
        let count = 0;
        response.on("data", (chunk) => {
          count += chunk.length;
          if (count > 32768) {
            request.destroy(new Error("OP metadata too large"));
          } else {
            chunks.push(chunk);
          }
        });
        response.on("end", () => resolve(Buffer.concat(chunks)));
        response.on("error", () =>
          reject(new Error("OP metadata unavailable")),
        );
      },
    );
    request.setTimeout(5000, () =>
      request.destroy(new Error("OP metadata timeout")),
    );
    request.on("error", () => reject(new Error("OP metadata unavailable")));
  });
  return validateMetadata(c, parseJson(bytes));
}
export async function verifyRpBinary(path) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat(),
      lock = JSON.parse(
        await readFile(
          new URL("./oauth2-proxy.lock.json", import.meta.url),
          "utf8",
        ),
      ),
      artifact = lock.artifacts[process.platform + "-" + process.arch];
    if (
      !artifact ||
      !stat.isFile() ||
      (stat.mode & 0o022) !== 0 ||
      stat.size > 67108864 ||
      createHash("sha256")
        .update(await handle.readFile())
        .digest("hex") !== artifact.executableSha256
    ) {
      throw new Error("Unpinned RP executable");
    }
  } finally {
    await handle.close();
  }
}
