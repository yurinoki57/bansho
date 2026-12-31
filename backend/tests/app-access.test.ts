import { it, expect, beforeAll, beforeEach } from "vitest";
import { env } from "cloudflare:workers";
import { setup, origin } from "./multi-rp-fixture";

import { CryptoAuthTokens } from "../src/adapter/outbound/crypto/auth-tokens";
const tokens = new CryptoAuthTokens();
let fixture: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  fixture = await setup();
});
beforeEach(async () => {
  await env.DB.prepare("DROP TRIGGER IF EXISTS fail_save").run();
  await env.DB.prepare("DELETE FROM admin_account").run();
  await env.DB.prepare("DELETE FROM general_user").run();
  for (const actor of [fixture.a, fixture.b]) {
    await env.DB.prepare(
      "INSERT INTO general_user(internal_id,user_id_normalised,display_name,password_record,version,created_at_ms) VALUES (?,?,?,'{}',1,0)",
    )
      .bind(actor.id, actor.rp.clientId, actor.rp.displayName)
      .run();
  }
});
interface Snapshot {
  registryVersion: string;
  user: { version: number };
  suspended: boolean;
  apps: { clientId: string; allowed: boolean }[];
}
async function prepare(): Promise<
  Pick<typeof fixture, "send" | "a" | "b"> & {
    path: string;
    read: () => Promise<Snapshot>;
    csrf: () => Promise<string>;
    put: (
      ids: string[],
      suspended?: boolean,
      version?: number,
      token?: string,
      registry?: string,
    ) => Promise<Response>;
    grant: () => Promise<string | null>;
  }
> {
  const { send, a, b } = fixture;
  const admin = tokens.operationId(),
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
  const path = "/api/admin/users/" + a.id + "/access";
  const get = (): Promise<Response> => send(path, { headers: { cookie } });
  const read = async (): Promise<Snapshot> => {
    const res = await get();
    expect(res.status).toBe(200);
    return res.json<{
      registryVersion: string;
      user: { version: number };
      suspended: boolean;
      apps: { clientId: string; allowed: boolean }[];
    }>();
  };
  const csrf = async (): Promise<string> => {
    const response = await send("/api/admin/action-token", {
      headers: { cookie },
    });
    return (await response.json<{ csrfToken: string }>()).csrfToken;
  };
  const put = async (
    allowedClientIds: string[],
    suspended = false,
    expectedVersion = 1,
    token?: string,
    registryVersion?: string,
  ): Promise<Response> =>
    send(path, {
      method: "PUT",
      headers: {
        cookie,
        origin,
        "Content-Type": "application/json",
        "X-CSRF-Token": token ?? (await csrf()),
      },
      body: JSON.stringify({
        allowedClientIds,
        suspended,
        expectedVersion,
        registryVersion: registryVersion ?? (await read()).registryVersion,
      }),
    });
  const grant = (): Promise<string | null> =>
    env.DB.prepare(
      "SELECT grant_id FROM app_grant WHERE general_user_id=? AND client_id=?",
    )
      .bind(a.id, a.rp.clientId)
      .first<string>("grant_id");
  return { a, b, send, path, put, read, csrf, grant };
}
it("移行した利用者は許可なし。再適用では同じ付与を保ち、再付与は世代を変える", async () => {
  const { a, put, read, grant } = await prepare();
  const ids = [a.rp.clientId];
  expect((await read()).apps.map((x) => x.allowed)).toEqual([false, false]);
  expect((await put(ids)).status).toBe(200);
  const first = await grant();
  expect(first).toBeTruthy();
  expect((await put(ids, false, 2)).status).toBe(200);
  expect(await grant()).toEqual(first);
  expect((await put([], false, 3)).status).toBe(200);
  expect(await grant()).toBeNull();
  expect((await put(ids, false, 4)).status).toBe(200);
  expect(await grant()).not.toEqual(first);
  await env.DB.prepare(
    "UPDATE general_user SET user_id_normalised='renamed' WHERE internal_id=?",
  )
    .bind(a.id)
    .run();
  expect(await grant()).toBeTruthy();
  await env.DB.prepare("DELETE FROM general_user WHERE internal_id=?")
    .bind(a.id)
    .run();
  expect(await grant()).toBeNull();
  await env.DB.prepare(
    "INSERT INTO general_user(internal_id,user_id_normalised,display_name,password_record,version,created_at_ms) VALUES (?,'renamed',?,'{}',1,0)",
  )
    .bind(tokens.operationId(), a.rp.displayName)
    .run();
  expect(
    await env.DB.prepare("SELECT count(*) AS n FROM app_grant").first("n"),
  ).toBe(0);
});
it("同じ版からの同時更新は一方だけを確定する", async () => {
  const { a, b, put, read } = await prepare();
  const responses = await Promise.all([
    put([a.rp.clientId]),
    put([b.rp.clientId]),
  ]);
  expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
  const value = await read();
  expect(value.user.version).toBe(2);
  expect(value.apps.filter((x) => x.allowed)).toHaveLength(1);
});
it("管理認証・CSRF・重複・未登録・競合の拒否とトークン単回消費", async () => {
  const { a, b, send, path, put, read, csrf } = await prepare();
  expect((await send(path)).status).toBe(401);
  expect((await put([], false, 1, "wrong")).status).toBe(403);
  const token = await csrf();
  expect((await put(["unknown"], false, 1, token)).status).toBe(400);
  expect(
    (await put([a.rp.clientId, a.rp.clientId], false, 1, token)).status,
  ).toBe(400);
  expect((await put([], false, 1, token, "a".repeat(64))).status).toBe(409);
  expect((await put([], false, 2, token)).status).toBe(409);
  expect((await put([b.rp.clientId], false, 1, token)).status).toBe(200);
  expect((await put([], true, 2, token)).status).toBe(403);
  expect((await read()).apps.map((x) => x.allowed)).toEqual([false, true]);
});
it("停止は当人の全端末だけを終了し、停止中に剥奪した許可は解除でも戻らない", async () => {
  const { a, b, put, read, grant } = await prepare();
  for (const user of [a, a, b]) {
    await env.DB.prepare(
      "INSERT INTO general_session(internal_id,token_hash,general_user_id,created_at_ms,absolute_expires_at_ms,last_used_at_ms) VALUES (?,?,?,0,43200000,0)",
    )
      .bind(tokens.operationId(), tokens.create().hash, user.id)
      .run();
  }
  const sessions = (): Promise<D1Result> =>
    env.DB.prepare("SELECT general_user_id FROM general_session").all();
  expect((await put([a.rp.clientId], true)).status).toBe(200);
  expect((await read()).suspended).toBe(true);
  expect((await sessions()).results).toEqual([{ general_user_id: b.id }]);
  expect(await grant()).toBeTruthy();
  expect((await put([], true, 2)).status).toBe(200);
  expect((await put([], false, 3)).status).toBe(200);
  expect(await grant()).toBeNull();
  expect((await sessions()).results).toEqual([{ general_user_id: b.id }]);
});
it("保存途中の障害は結果不明とし、部分的に変更しない", async () => {
  const { a, put, read, grant, csrf } = await prepare();
  const token = await csrf();
  await env.DB.prepare(
    "CREATE TRIGGER fail_save BEFORE UPDATE ON general_user BEGIN SELECT RAISE(ABORT,'test'); END",
  ).run();
  expect(await (await put([a.rp.clientId], true, 1, token)).json()).toEqual({
    error: { code: "RESULT_UNKNOWN" },
  });
  expect(await grant()).toBeNull();
  expect((await read()).suspended).toBe(false);
});
