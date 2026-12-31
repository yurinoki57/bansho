import accessMigration from "../migrations/0017_app_access.sql?raw";
import appMigration from "../migrations/0019_app_authorization.sql?raw";
import sharedMigration from "../migrations/0020_browser_login.sql?raw";
import rpMigration from "../migrations/0021_rp_session.sql?raw";
const browserMigration = sharedMigration + rpMigration;
const grantMigration = appMigration + browserMigration;
import accessBindingMigration from "../migrations/0015_oidc_access_binding.sql?raw";
import codeBindingMigration from "../migrations/0014_oidc_code_binding.sql?raw";
import m0 from "../migrations/0001_admin_account.sql?raw";
import m1 from "../migrations/0002_admin_login.sql?raw";
import m2 from "../migrations/0003_admin_action_token.sql?raw";
import m3 from "../migrations/0004_general_user.sql?raw";
import m4 from "../migrations/0005_admin_user_mutation_decision.sql?raw";
import m5 from "../migrations/0006_general_session.sql?raw";
import m6 from "../migrations/0007_general_login.sql?raw";
import m7 from "../migrations/0008_oidc_authorization.sql?raw";
import m8 from "../migrations/0009_oidc_token.sql?raw";
import m9 from "../migrations/0010_general_login_reason.sql?raw";
import { expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { generateKeyPair, exportJWK, jwtVerify } from "jose";
import { createHash, randomBytes } from "node:crypto";
import { CryptoPasswordHasher } from "../src/adapter/outbound/crypto/password-hasher";
import worker from "../src/index";
function required(value: string | null | undefined): string {
  if (!value) {
    throw new Error("Missing fictional response field");
  }
  return value;
}
it("connects enabled Worker authorization, login HTML/API, code, signed tokens, UserInfo and revocation", async () => {
  for (const statement of [
    m0,
    m1,
    m2,
    m3,
    m4,
    m5,
    m6,
    m7,
    m8,
    m9,
    codeBindingMigration,
    accessBindingMigration,
    accessMigration,
    grantMigration,
  ]
    .join("\n")
    .split(";")
    .filter((value) => value.trim())) {
    await env.DB.prepare(statement).run();
  }
  const origin = "https://localhost:8787",
    resource = "https://resource.example.test",
    password = "fictional-user-flow-password";
  const keys = await generateKeyPair("RS256", {
    modulusLength: 2048,
    extractable: true,
  });
  const secret = randomBytes(32).toString("base64url"),
    verifier = randomBytes(32).toString("base64url"),
    id = crypto.randomUUID();
  const hashed = await new CryptoPasswordHasher().hash(password);
  if (hashed.kind !== "hashed") {
    throw new Error("Fixture unavailable");
  }
  await env.DB.prepare(
    "INSERT INTO general_user(internal_id,user_id_normalised,display_name,password_record,version,created_at_ms) VALUES (?,'fixture-user','Fictional display',?,1,0)",
  )
    .bind(id, hashed.record)
    .run();
  await env.DB.prepare(
    "INSERT INTO app_grant SELECT internal_id,'fixture-client',? FROM general_user",
  )
    .bind(crypto.randomUUID())
    .run();
  const bindings = {
    ...env,
    PUBLIC_ORIGIN: origin,
    OIDC_ENABLED: "true",
    OIDC_CONFIG: JSON.stringify({
      clientId: "fixture-client",
      clientSecretHash: createHash("sha256").update(secret).digest("hex"),
      displayName: "サンプルアプリ",
      resourceOrigin: resource,
      redirectUri: resource + "/oauth2/callback",
      resourceAudience: "fixture-resource",
    }),
    OIDC_SIGNING_KEYS: JSON.stringify({
      activePrivateJwk: await exportJWK(keys.privateKey),
      previousPublicJwks: [],
    }),
  };
  const parameters = new URLSearchParams({
    client_id: "fixture-client",
    redirect_uri: resource + "/oauth2/callback",
    response_type: "code",
    scope: "openid profile",
    state: "fictional-state",
    nonce: "fictional-nonce",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  });
  const authorization = await worker.fetch(
    new Request(origin + "/oidc/authorize?" + parameters.toString()),
    bindings,
  );
  expect(authorization.status).toBe(302);
  const location = required(authorization.headers.get("Location")),
    cookie =
      required(authorization.headers.get("Set-Cookie")).split(";", 1)[0] ?? "";
  const page = await worker.fetch(
    new Request(origin + location, { headers: { Cookie: cookie } }),
    bindings,
  );
  expect(page.status).toBe(200);
  const html = await page.text();
  expect(html).toContain('data-page="user-login"');
  const requestId = required(html.match(/data-request-id="([^"]+)"/u)?.[1]),
    csrfToken = required(html.match(/data-csrf-token="([^"]+)"/u)?.[1]);
  const login = await worker.fetch(
    new Request(origin + "/api/user/login", {
      method: "POST",
      headers: {
        Origin: origin,
        Cookie: cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        userId: "fixture-user",
        password,
        requestId,
        csrfToken,
      }),
    }),
    bindings,
  );
  expect(login.status).toBe(200);
  const result: unknown = await login.json();
  if (
    !result ||
    typeof result !== "object" ||
    !("next" in result) ||
    typeof result.next !== "string"
  ) {
    throw new Error("Invalid fictional login response");
  }
  const session =
    required(login.headers.get("Set-Cookie")).split(";", 1)[0] ?? "";
  const continuation = await worker.fetch(
    new Request(origin + result.next, {
      headers: { Cookie: cookie + "; " + session },
    }),
    bindings,
  );
  expect(continuation.status).toBe(302);
  const callback = new URL(required(continuation.headers.get("Location")));
  expect(callback.origin).toBe(resource);
  expect(callback.searchParams.get("state")).toBe("fictional-state");
  const basic =
    "Basic " + Buffer.from("fixture-client:" + secret).toString("base64");
  const tokenResponse = await worker.fetch(
    new Request(origin + "/oidc/token", {
      method: "POST",
      headers: {
        Authorization: basic,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: required(callback.searchParams.get("code")),
        redirect_uri: resource + "/oauth2/callback",
        code_verifier: verifier,
      }),
    }),
    bindings,
  );
  expect(tokenResponse.status).toBe(200);
  const tokens: unknown = await tokenResponse.json();
  if (
    !tokens ||
    typeof tokens !== "object" ||
    !("access_token" in tokens) ||
    !("id_token" in tokens) ||
    typeof tokens.access_token !== "string" ||
    typeof tokens.id_token !== "string"
  ) {
    throw new Error("Invalid fictional token response");
  }
  expect(
    (
      await jwtVerify(tokens.id_token, keys.publicKey, {
        issuer: origin,
        audience: "fixture-client",
      })
    ).payload.sub,
  ).toBe(id);
  const userinfo = await worker.fetch(
    new Request(origin + "/oidc/userinfo", {
      headers: { Authorization: "Bearer " + tokens.access_token },
    }),
    bindings,
  );
  expect(userinfo.status).toBe(200);
  expect(await userinfo.json()).toMatchObject({
    sub: id,
    name: "Fictional display",
    preferred_username: "fixture-user",
  });
  const accessToken = tokens.access_token;
  const introspect = (): Promise<Response> =>
    worker.fetch(
      new Request(origin + "/oidc/introspect", {
        method: "POST",
        headers: {
          Authorization: basic,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          token: accessToken,
          token_type_hint: "access_token",
        }),
      }),
      bindings,
    );
  expect(await (await introspect()).json()).toMatchObject({
    active: true,
    sub: id,
    aud: "fixture-resource",
  });
  await env.DB.prepare("DELETE FROM general_user WHERE internal_id=?")
    .bind(id)
    .run();
  expect(await (await introspect()).json()).toEqual({ active: false });
  expect(
    (await worker.fetch(new Request(origin + "/api/admin/session"), bindings))
      .status,
  ).toBe(401);
});
