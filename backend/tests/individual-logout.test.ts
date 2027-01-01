import { beforeAll, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { setup, required, type Actor, type Grant } from "./multi-rp-fixture";
import migration from "../migrations/0018_individual_logout.sql?raw";
import { D1AuthStateUnitOfWork } from "../src/adapter/outbound/d1/auth-state-unit-of-work";
let f: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  f = await setup();
  for (const sql of migration.split(";").filter((s) => s.trim())) {
    await env.DB.prepare(sql).run();
  }
});
const path = "/oidc/individual-logout";
const proof = (): string => randomBytes(32).toString("base64url");
function post(
  rp: Actor,
  body: Record<string, string> | string,
  url = path,
): Promise<Response> {
  return f.send(url, {
    method: "POST",
    headers: {
      Authorization:
        "Basic " +
        Buffer.from(rp.rp.clientId + ":" + rp.secret).toString("base64"),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: typeof body === "string" ? body : new URLSearchParams(body),
  });
}
async function redeem(g: Grant): Promise<string> {
  const r = await f.exchange(g, g.actor);
  expect(r.status).toBe(200);
  return required((await r.json<{ access_token: string }>()).access_token);
}
async function sso(actor: Actor, session: string): Promise<Grant> {
  const r = await f.start(actor, session);
  const code = required(
    new URL(required(r.headers.get("Location"))).searchParams.get("code"),
  );
  return { actor, session, code };
}
it.each(["a", "b"] as const)(
  "%s のみを終了し、同一親の別ログイン・別RP・再SSOを維持する",
  async (key) => {
    const rp = f[key],
      other = key === "a" ? f.b : f.a;
    const first = await f.authorize(rp),
      token = await redeem(first);
    const second = await redeem(await sso(other, first.session));
    const sibling = await redeem(await sso(rp, first.session));
    const q = { operation_id: crypto.randomUUID(), proof: proof() };
    const body = { ...q, token };
    expect((await post(other, body)).status).toBe(409);
    expect((await post(rp, q, path + "/status")).status).toBe(404);
    const pending = await sso(rp, first.session);
    const [a, b, fresh] = await Promise.all([
      post(rp, body),
      post(rp, body),
      redeem(pending),
    ]);
    for (const r of [a, b]) {
      expect(r.status).toBe(200);
      expect(r.headers.get("Cache-Control")).toBe("no-store");
      expect(r.headers.has("Set-Cookie")).toBe(false);
      expect(await r.json()).toEqual({ status: "ended" });
    }
    expect((await post(rp, { ...body, token: fresh })).status).toBe(409);
    expect((await post(other, q, path + "/status")).status).toBe(404);
    expect(
      (await post(rp, { ...q, proof: proof() }, path + "/status")).status,
    ).toBe(404);
    expect(await (await post(rp, q, path + "/status")).json()).toEqual({
      status: "ended",
    });
    expect(await (await f.inspect(rp, token)).json()).toEqual({
      active: false,
    });
    expect(
      await (
        await post(
          rp,
          { token, bansho_activity: "passive" },
          "/oidc/introspect",
        )
      ).json(),
    ).toEqual({ active: false });
    expect(
      (
        await f.send("/oidc/userinfo", {
          headers: { Authorization: "Bearer " + token },
        })
      ).status,
    ).toBe(401);
    expect((await f.exchange(first, rp)).status).toBe(400);
    for (const value of [
      fresh,
      sibling,
      await redeem(await sso(rp, first.session)),
    ]) {
      expect(await (await f.inspect(rp, value)).json()).toMatchObject({
        active: true,
      });
    }
    expect(await (await f.inspect(other, second)).json()).toMatchObject({
      active: true,
    });
    await env.DB.prepare("DELETE FROM general_session").run();
    expect((await post(rp, q, path + "/status")).status).toBe(200);
    expect((await post(rp, body)).status).toBe(200);
  },
);
it("入力と認証を厳密に検証し、照会による失効を許さない", async () => {
  const q = {
    operation_id: crypto.randomUUID(),
    proof: proof(),
    token: proof(),
  };
  expect((await f.send(path)).status).toBe(405);
  expect((await f.send(path, { method: "POST", body: "abc" })).status).toBe(
    415,
  );
  expect((await post(f.a, "a".repeat(8193))).status).toBe(413);
  expect((await post({ ...f.a, secret: proof() }, q)).status).toBe(401);
  for (const body of [
    { ...q, foo: "bar" },
    { ...q, proof: "abc" },
    { ...q, operation_id: "x" },
    new URLSearchParams(q).toString() + "&token=x",
  ]) {
    expect((await post(f.a, body)).status).toBe(400);
  }
  expect((await post(f.a, q, path + "/status")).status).toBe(400);
});
it("結果保存失敗では一括取消し、時刻逆行・保持期限・清掃を区別する", async () => {
  const token = await redeem(await f.authorize(f.a));
  const q = { operation_id: crypto.randomUUID(), proof: proof() };
  await env.DB.prepare(
    "CREATE TRIGGER fail_result BEFORE INSERT ON individual_logout_result BEGIN SELECT RAISE(ABORT,'failure'); END",
  ).run();
  expect((await post(f.a, { ...q, token })).status).toBe(503);
  await env.DB.prepare("DROP TRIGGER fail_result").run();
  expect(await (await f.inspect(f.a, token)).json()).toMatchObject({
    active: true,
  });
  await post(f.a, { ...q, token });
  const status = (): Promise<Response> => post(f.a, q, path + "/status");
  expect((await status()).status).toBe(200);
  const change = async (t: number): Promise<void> => {
    await env.DB.prepare(
      "UPDATE individual_logout_result SET ended_at_ms=?1,retain_until_ms=?1+86400000 WHERE operation_id=?2",
    )
      .bind(t, q.operation_id)
      .run();
  };
  await change(Date.now() + 60000);
  expect((await status()).status).toBe(503);
  const expiry = Date.now();
  await change(expiry - 86400000);
  expect((await status()).status).toBe(404);
  for (const time of [expiry - 1, expiry]) {
    await new D1AuthStateUnitOfWork(env.DB, time).pruneExpired();
    expect(
      await env.DB.prepare(
        "SELECT count(*) AS n FROM individual_logout_result WHERE operation_id=?",
      )
        .bind(q.operation_id)
        .first("n"),
    ).toBe(time === expiry ? 0 : 1);
  }
});

it("異なる登録には失効を許さず、管理ログインを維持する", async () => {
  const admin = crypto.randomUUID(),
    now = Date.now() - 100;
  await env.DB.prepare(
    "INSERT INTO admin_account VALUES(1,?,'fixture-admin','{}',?,0)",
  )
    .bind(admin, crypto.randomUUID())
    .run();
  await env.DB.prepare("INSERT INTO admin_session VALUES(?,?,?,?,?)")
    .bind("a".repeat(64), admin, now, now + 43200000, now)
    .run();
  const token = await redeem(await f.authorize(f.a));
  const body = { token, operation_id: crypto.randomUUID(), proof: proof() };
  await env.DB.prepare("UPDATE oidc_access_token SET registration_hash=?")
    .bind("f".repeat(64))
    .run();
  expect((await post(f.a, body)).status).toBe(409);
  const fresh = await redeem(await f.authorize(f.b));
  expect((await post(f.b, { ...body, token: fresh })).status).toBe(200);
  expect(
    await env.DB.prepare(
      "SELECT last_used_at_ms FROM admin_session WHERE admin_id=?",
    )
      .bind(admin)
      .first("last_used_at_ms"),
  ).toBe(now);
});
it.each(["a", "b"] as const)(
  "全体終了は%sの同じ親だけを両アプリで終了する",
  async (key) => {
    const rp = f[key],
      other = key === "a" ? f.b : f.a;
    const first = await f.authorize(rp),
      token = await redeem(first);
    const sibling = await redeem(await sso(other, first.session));
    const separate = await redeem(await f.authorize(other));
    const q = { operation_id: crypto.randomUUID(), proof: proof() },
      body = { ...q, token };
    const all = "/oidc/session-logout";
    expect((await post(other, body, all)).status).toBe(409);
    expect((await post(rp, body, all)).status).toBe(200);
    expect((await post(rp, body, all)).status).toBe(200);
    expect((await post(rp, q, all + "/status")).status).toBe(200);
    expect((await post(rp, q, path + "/status")).status).toBe(404);
    expect((await post(other, q, all + "/status")).status).toBe(404);
    expect(await (await f.inspect(other, sibling)).json()).toEqual({
      active: false,
    });
    expect(await (await f.inspect(rp, token)).json()).toEqual({
      active: false,
    });
    expect(await (await f.inspect(other, separate)).json()).toMatchObject({
      active: true,
    });
  },
);
it("全体終了が失敗したときに親と結果が別々に確定しない", async () => {
  const first = await f.authorize(f.a),
    token = await redeem(first);
  const q = { operation_id: crypto.randomUUID(), proof: proof() };
  const all = "/oidc/session-logout";
  await env.DB.prepare(
    "CREATE TRIGGER skip_parent BEFORE DELETE ON general_session BEGIN SELECT RAISE(IGNORE); END",
  ).run();
  expect((await post(f.a, { ...q, token }, all)).status).toBe(503);
  await env.DB.prepare("DROP TRIGGER skip_parent").run();
  expect((await post(f.a, q, all + "/status")).status).toBe(404);
  expect(await (await f.inspect(f.a, token)).json()).toMatchObject({
    active: true,
  });
  expect((await post(f.a, { ...q, token })).status).toBe(200);
  expect((await post(f.a, q, all + "/status")).status).toBe(404);
  expect((await post(f.a, { ...q, token }, all)).status).toBe(409);
  await sso(f.b, first.session);
});
it("別の本人への切り替えは元の親だけを失効し、古い画面から新しいログインを終了できない", async () => {
  const g = await f.authorize(f.a),
    old = await redeem(g),
    other = await redeem(await f.authorize(f.a));
  const next = await f.loginAndContinue(f.b, g.session);
  expect(next.continuation.status).toBe(302);
  expect(await (await f.inspect(f.a, old)).json()).toEqual({ active: false });
  expect(await (await f.inspect(f.a, other)).json()).toMatchObject({
    active: true,
  });
  expect(
    (
      await post(
        f.a,
        { token: old, operation_id: crypto.randomUUID(), proof: proof() },
        "/oidc/session-logout",
      )
    ).status,
  ).toBe(409);
  const b = await redeem(await sso(f.b, next.session));
  expect(await (await f.inspect(f.b, b)).json()).toMatchObject({
    active: true,
    sub: f.b.id,
  });
});
it("同じ本人が再認証しても全体終了まで両アプリを維持し、終了時は両方を失効する", async () => {
  const g = await f.authorize(f.a),
    old = await redeem(g);
  const again = await f.loginAndContinue(f.a, g.session);
  expect(again.continuation.status).toBe(302);
  const other = await redeem(await sso(f.b, again.session));
  expect(await (await f.inspect(f.a, old)).json()).toMatchObject({
    active: true,
  });
  expect(
    (
      await post(
        f.b,
        { token: other, operation_id: crypto.randomUUID(), proof: proof() },
        "/oidc/session-logout",
      )
    ).status,
  ).toBe(200);
  expect(
    (await (await f.inspect(f.a, old)).json<{ active: boolean }>()).active,
  ).toBe(false);
});
