import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, writeFile, rm, chmod, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import {
  validateRpConfig,
  renderRpConfig,
  validateMetadata,
  readRpConfig,
  parseJson,
  verifyRpBinary,
} from "../oidc/rp-config.mjs";
const base = {
  version: 1,
  mode: "bridge",
  issuer: "https://op.example.invalid",
  resourceOrigin: "https://resource.example.invalid",
  clientId: "sample",
  resourceAudience: "resource",
  listenPort: 4180,
  bridgeOrigin: "https://127.0.0.1:9443",
  clientSecretFile: "/private/client-secret",
  cookieSecretFile: "/private/cookie-secret",
  providerCaFile: "/private/ca.pem",
};
function metadata() {
  return {
    issuer: base.issuer,
    authorization_endpoint: base.issuer + "/oidc/authorize",
    token_endpoint: base.issuer + "/oidc/token",
    jwks_uri: base.issuer + "/oidc/jwks",
    userinfo_endpoint: base.issuer + "/oidc/userinfo",
    introspection_endpoint: base.issuer + "/oidc/introspect",
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    response_modes_supported: ["query", "form_post"],
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: ["RS256"],
    token_endpoint_auth_methods_supported: ["client_secret_basic"],
    introspection_endpoint_auth_methods_supported: ["client_secret_basic"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: ["openid", "profile"],
    authorization_response_iss_parameter_supported: true,
  };
}
test("production settings fix loopback RP, bridge TLS, secure cookies, nonce and internal-only identity", () => {
  const text = renderRpConfig(validateRpConfig(base));
  for (const line of [
    'http_address = "127.0.0.1:4180"',
    "skip_oidc_discovery = true",
    "insecure_oidc_skip_nonce = false",
    'cookie_name = "__Host-bansho_rp"',
    "cookie_secure = true",
    "cookie_httponly = true",
    'cookie_samesite = "lax"',
    'cookie_expire = "12h"',
    'cookie_refresh = "0"',
    "cookie_csrf_per_request_limit = 7",
    'cookie_csrf_expire = "10m"',
    "pass_basic_auth = false",
    "pass_user_headers = false",
    "pass_authorization_header = false",
    "set_authorization_header = false",
    "set_xauthrequest = true",
    "whitelist_domains = []",
    "request_logging = false",
    "auth_logging = false",
    "standard_logging = false",
  ]) {
    assert.ok(text.includes(line), line);
  }
  assert.ok(
    text.includes('redeem_url = "' + base.bridgeOrigin + '/oidc/token"'),
  );
  assert.ok(text.includes('login_url = "' + base.issuer + '/oidc/authorize"'));
  assert.ok(!text.includes("client_secret ="));
});
for (const patch of [
  { extra: true },
  { clientId: null },
  { resourceAudience: undefined },
  { issuer: "http://op.example.invalid" },
  { issuer: "https://op.example.invalid/path" },
  { bridgeOrigin: "https://external.example.invalid:9443" },
  { bridgeOrigin: base.issuer },
  { mode: "direct" },
  { listenPort: 0 },
  { listenPort: 1.5 },
  { clientSecretFile: "relative" },
  { cookieSecretFile: base.clientSecretFile },
  { resourceOrigin: "https://bad;host.example.invalid" },
]) {
  test("invalid RP boundary: " + JSON.stringify(patch), () => {
    assert.throws(() => validateRpConfig({ ...base, ...patch }));
  });
}
test("direct Discovery is limited to isolated loopback origins", () => {
  const config = validateRpConfig({
    ...base,
    mode: "direct",
    issuer: "https://127.0.0.1:9444",
    resourceOrigin: "https://localhost:9445",
  });
  const text = renderRpConfig(config);
  assert.ok(!text.includes("skip_oidc_discovery"));
  assert.ok(!text.includes("redeem_url"));
});
test("metadata must preserve every public endpoint and fixed advertised capabilities", () => {
  assert.equal(validateMetadata(base, metadata()), true);
  for (const key of [
    "issuer",
    "authorization_endpoint",
    "token_endpoint",
    "jwks_uri",
    "userinfo_endpoint",
    "introspection_endpoint",
  ]) {
    assert.throws(() =>
      validateMetadata(base, {
        ...metadata(),
        [key]: "https://other.example.invalid",
      }),
    );
  }
  for (const [key, value] of [
    ["code_challenge_methods_supported", ["plain"]],
    ["id_token_signing_alg_values_supported", ["RS256", "HS256"]],
    ["token_endpoint_auth_methods_supported", ["client_secret_post"]],
    ["response_modes_supported", ["query", "query"]],
    ["authorization_response_iss_parameter_supported", false],
  ]) {
    assert.throws(() =>
      validateMetadata(base, { ...metadata(), [key]: value }),
    );
  }
});
test("private configuration rejects public, linked, duplicate and reused/terminated secrets", async () => {
  const directory = await mkdtemp(join(tmpdir(), "bansho-rp-settings-"));
  try {
    const config = {
        ...base,
        clientSecretFile: join(directory, "client"),
        cookieSecretFile: join(directory, "cookie"),
        providerCaFile: join(directory, "ca"),
      },
      path = join(directory, "settings.json"),
      secret = randomBytes(32).toString("base64url");
    await writeFile(config.clientSecretFile, secret, { mode: 0o600 });
    await writeFile(
      config.cookieSecretFile,
      randomBytes(32).toString("base64url"),
      { mode: 0o600 },
    );
    await writeFile(config.providerCaFile, "synthetic public CA", {
      mode: 0o600,
    });
    await writeFile(path, JSON.stringify(config), { mode: 0o600 });
    assert.deepEqual(await readRpConfig(path), config);
    await chmod(path, 0o644);
    await assert.rejects(() => readRpConfig(path));
    await chmod(path, 0o600);
    await symlink(path, join(directory, "link"));
    await assert.rejects(() => readRpConfig(join(directory, "link")));
    await writeFile(config.cookieSecretFile, secret);
    await assert.rejects(() => readRpConfig(path));
    await writeFile(
      config.cookieSecretFile,
      randomBytes(32).toString("base64url") + "\n",
    );
    await assert.rejects(() => readRpConfig(path));
    assert.throws(() =>
      parseJson(Buffer.from('{"mode":"bridge","mo\\u0064e":"direct"}')),
    );
    assert.throws(() => parseJson(Buffer.from([0xc0, 0xaf])));
    await assert.rejects(() => verifyRpBinary("/usr/bin/true"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
