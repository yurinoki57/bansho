import { expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { origin, setup, type Actor } from "./multi-rp-fixture";
import { CryptoAuthTokens } from "../src/adapter/outbound/crypto/auth-tokens";
import { migrateCatalog } from "../src/adapter/outbound/configuration/managed-registry";
import migration from "../migrations/0022_app_registry.sql?raw";
it("既存連携を移し、登録と失効を対象ごとに確定する", async () => {
  const { bindings, a, b, logout, authorize, exchange, inspect, send, start } =
    await setup();
  const first = await authorize(a),
    other = await authorize(b);
  const old = await exchange(first, a);
  const { access_token: token } = await old.json<{ access_token: string }>();
  for (const sql of migration
    .split(/;\n(?=CREATE|$)/u)
    .filter((s) => s.trim())) {
    await env.DB.prepare(sql).run();
  }
  const initial = migrateCatalog(origin, bindings.OIDC_CONFIG, true);
  bindings.OIDC_CONFIG = "D1";
  const path = "/api/admin/apps";
  const tokens = new CryptoAuthTokens(),
    admin = tokens.operationId(),
    session = tokens.create(),
    now = Date.now() - 1000;
  await env.DB.prepare(
    "INSERT INTO admin_account VALUES(1,?,'fixture-admin','{}',?,0)",
  )
    .bind(admin, tokens.operationId())
    .run();
  await env.DB.prepare("INSERT INTO admin_session VALUES(?,?,?,?,?)")
    .bind(session.hash, admin, now, now + 43200000, now)
    .run();
  const cookie = "__Host-bansho_admin_session=" + session.value;
  const get = (): Promise<Response> => send(path, { headers: { cookie } });
  expect((await get()).status).toBe(503);
  await env.DB.prepare("INSERT INTO app_registry VALUES(1,?,1,?)")
    .bind(origin, JSON.stringify(initial?.entries))
    .run();
  expect((await send(path)).status).toBe(401);
  expect(await (await inspect(a, token)).json()).toMatchObject({
    active: true,
  });
  const list = await get();
  expect(await list.text()).not.toContain("clientSecret");
  const write = async (
    method: string,
    id: string,
    expectedVersion: number,
    data: object = {},
    scope = method,
    operationId = crypto.randomUUID(),
  ): Promise<Response> => {
    const csrf = await send(
      "/api/admin/app-action?method=" + scope + "&clientId=" + id,
      { headers: { cookie } },
    );
    const { csrfToken } = await csrf.json<{ csrfToken: string }>();
    return send(path + (id ? "/" + id : ""), {
      method,
      headers: {
        cookie,
        origin,
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({ expectedVersion, operationId, ...data }),
    });
  };
  const resourceOrigin = "https://new.example.test",
    fields = {
      displayName: "読書",
      redirectUris: [resourceOrigin + "/login"],
      postLogoutRedirectUris: [resourceOrigin + "/logout"],
    };
  expect(
    (
      await write("POST", "", 1, {
        ...fields,
        resourceOrigin,
        redirectUris: [a.rp.redirectUri],
      })
    ).status,
  ).toBe(400);
  const options = {
    browserContinuation: false,
    sessionPolicy: { idleSeconds: 259200, absoluteSeconds: 31536000 },
    defaultMaxAge: 0,
  };
  for (const invalid of [
    { browserContinuation: null },
    { browserContinuation: 1 },
    { sessionPolicy: { absoluteSeconds: 1 } },
    { sessionPolicy: { idleSeconds: 0 } },
    { sessionPolicy: { idleSeconds: 259201 } },
    { sessionPolicy: { idleSeconds: 1, absoluteSeconds: 31536001 } },
    { sessionPolicy: { idleSeconds: 1, extra: true } },
    { defaultMaxAge: 43201 },
    { defaultMaxAge: 1.5 },
  ]) {
    expect(
      (await write("POST", "", 1, { ...fields, resourceOrigin, ...invalid }))
        .status,
    ).toBe(400);
  }
  const op = crypto.randomUUID();
  const created = await write(
    "POST",
    "",
    1,
    { ...fields, resourceOrigin, ...options },
    "POST",
    op,
  );
  expect(created.status).toBe(201);
  const { app, clientSecret } = await created.json<{
    app: { clientId: string; version: number };
    clientSecret: string;
  }>();
  expect(app).toMatchObject(options);
  const savedList = await (
    await get()
  ).json<{ apps: { clientId: string }[] }>();
  expect(
    savedList.apps.find((item) => item.clientId === app.clientId),
  ).toMatchObject(options);
  expect(
    (await write("DELETE", app.clientId, app.version, {}, "DELETE", op)).status,
  ).toBe(409);
  expect((await get()).status).toBe(200);
  expect(await (await get()).text()).not.toContain(clientSecret);
  expect(
    await env.DB.prepare("SELECT entries FROM app_registry").first("entries"),
  ).not.toContain(clientSecret);
  const actor: Actor = {
    ...a,
    secret: clientSecret,
    rp: {
      ...a.rp,
      clientId: app.clientId,
      resourceAudience: app.clientId,
      resourceOrigin,
      redirectUri: resourceOrigin + "/login",
      postLogoutRedirectUris: [resourceOrigin + "/logout"],
    },
  };
  expect((await start(actor)).status).toBe(302);
  const uid = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO general_user(internal_id,user_id_normalised,display_name,password_record,version,created_at_ms) SELECT ?,?,'新規ユーザー',password_record,1,0 FROM general_user WHERE internal_id=?",
  )
    .bind(uid, app.clientId, a.id)
    .run();
  await env.DB.prepare("INSERT INTO app_grant VALUES(?,?,?)")
    .bind(uid, app.clientId, crypto.randomUUID())
    .run();
  const grant = await authorize(actor);
  const exchangeNew = await exchange(grant, actor);
  expect(exchangeNew.status).toBe(200);
  const issued = await exchangeNew.json<{ access_token: string }>();
  await logout(grant, issued.access_token, b);
  expect(
    (await write("DELETE", app.clientId, app.version, {}, "PATCH")).status,
  ).toBe(403);
  const patch = {
    displayName: "変更",
    redirectUris: [a.rp.resourceOrigin + "/new"],
    postLogoutRedirectUris: a.rp.postLogoutRedirectUris,
  };
  expect((await write("PATCH", a.rp.clientId, 0, patch)).status).toBe(200);
  expect((await write("PATCH", a.rp.clientId, 0, patch)).status).toBe(409);
  expect((await start(a)).status).not.toBe(302);
  expect(await (await inspect(a, token)).json()).toMatchObject({
    active: false,
  });
  expect((await exchange(other, b)).status).toBe(200);
  const edit = async (
    version: number,
    changes: object,
  ): Promise<{ version: number }> => {
    const response = await write("PATCH", app.clientId, version, {
      ...fields,
      displayName: "別名",
      ...changes,
    });
    expect(response.status).toBe(200);
    return (await response.json<{ app: { version: number } }>()).app;
  };
  const retained = await edit(app.version, {});
  expect(retained).toMatchObject(options);
  const replacement = {
    browserContinuation: true,
    sessionPolicy: { idleSeconds: 1 },
    defaultMaxAge: 43200,
  };
  const updated = await edit(retained.version, replacement);
  expect(updated).toMatchObject(replacement);
  expect(updated).not.toHaveProperty("sessionPolicy.absoluteSeconds");
  const cleared = await edit(updated.version, {
    browserContinuation: null,
    sessionPolicy: null,
    defaultMaxAge: null,
  });
  for (const key of Object.keys(options)) {
    expect(cleared).not.toHaveProperty(key);
  }
  expect((await write("DELETE", app.clientId, cleared.version)).status).toBe(
    204,
  );
  expect((await start(actor)).status).not.toBe(302);
  expect((await write("DELETE", a.rp.clientId, 3)).status).toBe(204);
  expect((await write("DELETE", b.rp.clientId, 0)).status).toBe(204);
  expect(await (await get()).json()).toMatchObject({ apps: [] });
  expect(
    await env.DB.prepare("SELECT count(*) AS n FROM app_grant").first("n"),
  ).toBe(0);
});
