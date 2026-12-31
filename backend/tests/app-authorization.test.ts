import { beforeAll, beforeEach, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { setup, required, type Actor, type Grant } from "./multi-rp-fixture";
let f: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  f = await setup();
});
async function allow(rp: Actor): Promise<void> {
  await env.DB.prepare("INSERT INTO app_grant VALUES(?,?,?)")
    .bind(f.a.id, rp.rp.clientId, crypto.randomUUID())
    .run();
}
beforeEach(async () => {
  await env.DB.prepare("DELETE FROM general_session").run();
  await env.DB.prepare("DELETE FROM app_grant").run();
  await allow(f.a);
});
function code(actor: Actor, session: string, r: Response): Grant {
  expect(r.status).toBe(302);
  return {
    actor,
    session,
    code: required(
      new URL(required(r.headers.get("Location"))).searchParams.get("code"),
    ),
  };
}
async function redeem(g: Grant): Promise<string> {
  const r = await f.exchange(g, g.actor);
  expect(r.status).toBe(200);
  return required((await r.json<{ access_token: string }>()).access_token);
}
async function inactive(token: string): Promise<void> {
  expect(await (await f.inspect(f.a, token)).json()).toEqual({ active: false });
  const passive = await f.send("/oidc/introspect", {
    method: "POST",
    headers: {
      Authorization:
        "Basic " +
        Buffer.from(f.a.rp.clientId + ":" + f.a.secret).toString("base64"),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ token, bansho_activity: "passive" }),
  });
  expect(await passive.json()).toEqual({ active: false });
  expect(
    (
      await f.send("/oidc/userinfo", {
        headers: { Authorization: "Bearer " + token },
      })
    ).status,
  ).toBe(401);
}
it("未許可の新規認可とSSOを拒否し、同じ親で許可先だけ使える", async () => {
  await env.DB.prepare("DELETE FROM app_grant").run();
  await allow(f.b);
  const { continuation, session } = await f.loginAndContinue(f.a);
  const last = (): Promise<number | null> =>
    env.DB.prepare("SELECT last_used_at_ms FROM general_session").first(
      "last_used_at_ms",
    );
  const initial = await last();
  for (const r of [continuation, await f.start(f.a, session)]) {
    expect(r.status).toBe(403);
    expect(r.headers.get("Cache-Control")).toBe("no-store");
    expect(r.headers.has("Location")).toBe(false);
    const text = await r.text();
    expect(text).toContain("このアプリは使えません");
    expect(text).toContain("管理者にお問い合わせください。");
    expect(text).not.toContain(f.b.rp.displayName);
  }
  const silent = await f.start(f.a, session, true);
  const url = new URL(required(silent.headers.get("Location")));
  expect(url.origin).toBe(f.a.rp.resourceOrigin);
  expect(url.searchParams.get("error")).toBe("access_denied");
  expect(url.searchParams.has("code")).toBe(false);
  expect(await last()).toBe(initial);
  const other = await redeem(code(f.b, session, await f.start(f.b, session)));
  expect(await (await f.inspect(f.b, other)).json()).toMatchObject({
    active: true,
  });
});
it.each(["regrant", "legacy"])(
  "%s で旧コードとトークンを拒否し、別アプリの利用を妨げない",
  async (mode) => {
    const first = await f.authorize(f.a),
      token = await redeem(first),
      { session } = first;
    const old = code(f.a, session, await f.start(f.a, session));
    await allow(f.b);
    const other = await redeem(code(f.b, session, await f.start(f.b, session)));
    if (mode === "regrant") {
      await env.DB.prepare("DELETE FROM app_grant WHERE client_id=?")
        .bind(f.a.rp.clientId)
        .run();
      await inactive(token);
      await allow(f.a);
    } else {
      for (const table of ["oidc_access_token", "oidc_authorization_code"]) {
        await env.DB.prepare(
          "UPDATE " + table + " SET grant_id=NULL WHERE client_id=?",
        )
          .bind(f.a.rp.clientId)
          .run();
      }
    }
    await inactive(token);
    expect(await (await f.exchange(old, f.a)).json()).toMatchObject({
      error: "invalid_grant",
    });
    expect(await (await f.inspect(f.b, other)).json()).toMatchObject({
      active: true,
    });
    await redeem(code(f.a, session, await f.start(f.a, session)));
  },
);
it("判定不能を権限なしと区別する", async () => {
  const g = await f.authorize(f.a),
    token = await redeem(g);
  await env.DB.prepare(
    "ALTER TABLE app_grant RENAME TO unavailable_grant",
  ).run();
  try {
    const r = await f.start(f.a, g.session);
    expect(r.status).toBe(503);
    expect(await r.text()).toContain("今はログインできません");
    expect((await f.inspect(f.a, token)).status).toBe(503);
  } finally {
    await env.DB.prepare(
      "ALTER TABLE unavailable_grant RENAME TO app_grant",
    ).run();
  }
});
