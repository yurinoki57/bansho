import resetMigration from "../migrations/0024_password_reset.sql?raw";
import emailMigration from "../migrations/0023_email.sql?raw";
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
import { expect } from "vitest";
import { env } from "cloudflare:workers";
import { generateKeyPair, exportJWK } from "jose";
import { createHash, randomBytes } from "node:crypto";
import { CryptoPasswordHasher } from "../src/adapter/outbound/crypto/password-hasher";
import worker from "../src/index";
function required(value: string | null | undefined): string {
  if (!value) {
    throw new Error("Missing fictional response field");
  }
  return value;
}
import { z } from "zod";
import migration11 from "../migrations/0011_general_logout.sql?raw";
import migration12 from "../migrations/0012_admin_logout.sql?raw";
import migration13 from "../migrations/0013_standard_logout_request.sql?raw";
import migration16 from "../migrations/0016_logout_binding.sql?raw";

const origin = "https://localhost:8787",
  password = "fictional-user-flow-password";
function fixture(name: string): {
  id: string;
  secret: string;
  verifier: string;
  nonce: string;
  rp: {
    clientId: string;
    displayName: string;
    clientSecretHash: string;
    resourceOrigin: string;
    resourceAudience: string;
    redirectUri: string;
    postLogoutRedirectUris: [string];
  };
} {
  const resourceOrigin = "https://" + name + ".example.test",
    secret = randomBytes(32).toString("base64url");
  return {
    id: crypto.randomUUID(),
    nonce: crypto.randomUUID(),
    secret,
    verifier: randomBytes(32).toString("base64url"),
    rp: {
      clientId: name,
      displayName: name,
      clientSecretHash: createHash("sha256").update(secret).digest("hex"),
      resourceOrigin,
      resourceAudience: name + "-api",
      redirectUri: resourceOrigin + "/oauth2/callback",
      postLogoutRedirectUris: [resourceOrigin + "/bansho/logout/callback"],
    },
  };
}
type Actor = ReturnType<typeof fixture>;
type Grant = { actor: Actor; code: string; session: string };
function basic(actor: Actor, secret = actor.secret): string {
  return (
    "Basic " + Buffer.from(actor.rp.clientId + ":" + secret).toString("base64")
  );
}
async function setup(
  continuation = false,
  policy?: { idleSeconds: number; absoluteSeconds?: number },
  defaultMaxAge?: number,
  third = false,
): Promise<{
  bindings: { OIDC_CONFIG: string };
  a: Actor;
  b: Actor;
  c: Actor;
  keys: Awaited<ReturnType<typeof generateKeyPair>>;
  send: (
    path: string,
    init?: RequestInit,
    ctx?: ExecutionContext,
  ) => Promise<Response>;
  loginAndContinue: (
    actor: Actor,
    previous?: string,
  ) => Promise<{ continuation: Response; session: string }>;
  start: (
    actor: Actor,
    session?: string,
    silent?: boolean,
  ) => Promise<Response>;
  authorize: (actor: Actor) => Promise<Grant>;
  exchange: (grant: Grant, rp: Actor, secret?: string) => Promise<Response>;
  inspect: (actor: Actor, token: string) => Promise<Response>;
  logout: (grant: Grant, token: string, other: Actor) => Promise<void>;
}> {
  for (const table of [
    "password_reset",
    "pending_email",
    "verified_email",
    "email_dispatch",
    "individual_logout_result",
    "standard_logout_request",
    "admin_logout_decision",
    "admin_logout_operation",
    "general_logout_decision",
    "general_logout_operation",
    "oidc_token_decision",
    "oidc_access_token",
    "oidc_authorization_decision",
    "oidc_authorization_code",
    "oidc_authorization_request",
    "general_login_decision",
    "general_login_request",
    "general_login_failure",
    "general_login_limit",
    "general_session",
    "rp_session",
    "browser_login",
    "admin_user_mutation_decision",
    "admin_action_token",
    "auth_decision",
    "admin_session",
    "admin_login_request",
    "admin_login_failure",
    "admin_login_limit",
    "app_grant",
    "general_user",
    "admin_account",
  ]) {
    await env.DB.prepare(`DROP TABLE IF EXISTS ${table}`).run();
  }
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
    migration11,
    migration12,
    migration13,
    codeBindingMigration,
    accessBindingMigration,
    migration16,
    accessMigration,
    grantMigration,
    emailMigration,
    resetMigration,
  ]
    .join("\n")
    .split(";")
    .filter((value) => value.trim())) {
    await env.DB.prepare(statement).run();
  }

  const a = fixture("alpha"),
    b = fixture("bravo"),
    c = fixture("charlie");
  c.rp.resourceOrigin = a.rp.resourceOrigin;
  c.rp.redirectUri = a.rp.resourceOrigin + "/c/return";
  c.rp.postLogoutRedirectUris = [a.rp.resourceOrigin + "/c/logout"];
  const actors = third ? [a, b, c] : [a, b];
  const keys = await generateKeyPair("RS256", {
    modulusLength: 2048,
    extractable: true,
  });
  const hashed = await new CryptoPasswordHasher().hash(password);
  if (hashed.kind !== "hashed") {
    throw new Error("Fixture unavailable");
  }
  for (const actor of actors) {
    await env.DB.prepare(
      "INSERT INTO general_user(internal_id,user_id_normalised,display_name,password_record,version,created_at_ms) VALUES (?,?,?,?,1,0)",
    )
      .bind(actor.id, actor.rp.clientId, actor.rp.displayName, hashed.record)
      .run();
    for (const rp of actors) {
      await env.DB.prepare("INSERT INTO app_grant VALUES(?,?,?)")
        .bind(actor.id, rp.rp.clientId, crypto.randomUUID())
        .run();
    }
  }
  const bindings = {
    ...env,
    PUBLIC_ORIGIN: origin,
    OIDC_ENABLED: "true",
    OIDC_LOGOUT_ENABLED: "true",
    OIDC_CONFIG: JSON.stringify({
      version: 2,
      clients: [
        a.rp,
        continuation
          ? {
              ...b.rp,
              browserContinuation: true,
              sessionPolicy: policy,
              defaultMaxAge,
            }
          : b.rp,
        ...(third
          ? [
              {
                ...c.rp,
                redirectUri: undefined,
                redirectUris: [
                  a.rp.resourceOrigin + "/c/first",
                  c.rp.redirectUri,
                ],
                postLogoutRedirectUris: [
                  ...c.rp.postLogoutRedirectUris,
                  a.rp.resourceOrigin + "/c/end",
                ],
                browserContinuation: true,
                sessionPolicy: { idleSeconds: 60, absoluteSeconds: 120 },
              },
            ]
          : []),
      ],
    }),
    OIDC_SIGNING_KEYS: JSON.stringify({
      activePrivateJwk: await exportJWK(keys.privateKey),
      previousPublicJwks: [],
    }),
  };
  const send = (
    path: string,
    init?: RequestInit,
    ctx?: ExecutionContext,
  ): Promise<Response> =>
    worker.fetch(new Request(new URL(path, origin), init), bindings, ctx);
  const post = (
    path: string,
    headers: Record<string, string>,
    data: unknown,
  ): Promise<Response> =>
    send(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(data),
    });
  const form = (
    path: string,
    authorization: string,
    data: Record<string, string>,
  ): Promise<Response> =>
    send(path, {
      method: "POST",
      headers: {
        Authorization: authorization,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(data),
    });
  function start(
    actor: Actor,
    session?: string,
    silent = false,
    force = false,
  ): Promise<Response> {
    const rp = actor.rp;
    const parameters = new URLSearchParams({
      client_id: rp.clientId,
      redirect_uri: rp.redirectUri,
      response_type: "code",
      scope: "openid profile",
      state: rp.clientId,
      nonce: actor.nonce,
      code_challenge: createHash("sha256")
        .update(actor.verifier)
        .digest("base64url"),
      code_challenge_method: "S256",
    });
    if (force) {
      parameters.set("prompt", "login");
    }
    if (silent) {
      parameters.set("prompt", "none");
    }
    return send(
      "/oidc/authorize?" + parameters.toString(),
      session ? { headers: { Cookie: session } } : {},
    );
  }
  async function loginAndContinue(
    actor: Actor,
    previous?: string,
  ): Promise<{ continuation: Response; session: string }> {
    const rp = actor.rp;
    const authorization = await start(actor, previous, false, !!previous);
    expect(authorization.status).toBe(302);
    const location = required(authorization.headers.get("Location")),
      cookie =
        required(authorization.headers.get("Set-Cookie")).split(";", 1)[0] ??
        "";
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
          Cookie: previous ? cookie + "; " + previous : cookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          userId: rp.clientId,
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
    return { continuation, session };
  }
  async function authorize(actor: Actor): Promise<Grant> {
    const rp = actor.rp;
    const { continuation, session } = await loginAndContinue(actor);
    expect(continuation.status).toBe(302);
    const callback = new URL(required(continuation.headers.get("Location")));
    expect(callback.origin).toBe(rp.resourceOrigin);
    expect(callback.searchParams.get("state")).toBe(rp.clientId);

    expect(callback.pathname).toBe(new URL(rp.redirectUri).pathname);
    return {
      actor,
      code: required(callback.searchParams.get("code")),
      session,
    };
  }
  const exchange = (
    g: Grant,
    rp: Actor,
    secret = rp.secret,
  ): Promise<Response> =>
    form("/oidc/token", basic(rp, secret), {
      grant_type: "authorization_code",
      code: g.code,
      redirect_uri: rp.rp.redirectUri,
      code_verifier: g.actor.verifier,
    });
  const inspect = (actor: Actor, token: string): Promise<Response> =>
    form("/oidc/introspect", basic(actor), { token });
  async function logout(
    g: Grant,
    accessToken: string,
    other: Actor,
  ): Promise<void> {
    const { actor, session } = g;
    const headers = { Authorization: basic(actor) };
    expect(
      (
        await post(
          "/oidc/logout/requests",
          { Authorization: basic(other) },
          { accessToken },
        )
      ).status,
    ).toBe(400);
    const prepared = await post("/oidc/logout/requests", headers, {
      accessToken,
    });
    expect(prepared.status).toBe(200);
    const { next, operationId, state, browserProof } = z
      .object({
        next: z.string(),
        operationId: z.string(),
        state: z.string(),
        browserProof: z.string(),
      })
      .parse(await prepared.json());
    const mixed = new URL(next);
    mixed.searchParams.set(
      "post_logout_redirect_uri",
      other.rp.postLogoutRedirectUris[0],
    );
    const denied = await send(mixed.href, { headers: { Cookie: session } });
    expect(denied.status).toBe(400);
    expect(denied.headers.has("Location")).toBe(false);
    const staged = await send(next, { headers: { Cookie: session } });
    expect(staged.status).toBe(303);
    const stageCookie = required(staged.headers.get("Set-Cookie")).split(
      ";",
    )[0];
    const page = await send(required(staged.headers.get("Location")), {
      headers: { Cookie: session + "; " + required(stageCookie) },
    });
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('data-operation-id="' + operationId + '"');
    const csrfToken = required(html.match(/data-csrf-token="([^"]+)"/u)?.[1]);
    const opCookie = required(
      page.headers
        .getSetCookie()
        .find((item) => item.startsWith("__Host-bansho_user_logout_"))
        ?.split(";")[0],
    );
    const ended = await post(
      "/api/user/logout",
      { Origin: origin, Cookie: session + "; " + opCookie },
      { operationId, state, csrfToken },
    );
    expect(await ended.json()).toMatchObject({
      status: "ended",
      next: actor.rp.postLogoutRedirectUris[0] + "?state=" + state,
    });
    const proof = { operationId, state, browserProof };
    expect(
      (
        await post(
          "/oidc/logout/complete",
          { Authorization: basic(other) },
          proof,
        )
      ).status,
    ).toBe(400);
    expect(
      await (await post("/oidc/logout/complete", headers, proof)).json(),
    ).toEqual({ kind: "complete" });
    expect(await (await inspect(actor, accessToken)).json()).toEqual({
      active: false,
    });
  }
  return {
    a,
    b,
    c,
    keys,
    bindings,
    send,
    start,
    loginAndContinue,
    authorize,
    exchange,
    inspect,
    logout,
  };
}

export { setup, required, origin, type Actor, type Grant };
