import { expect, it } from "vitest";
import { jwtVerify, type JWTPayload } from "jose";
import { z } from "zod";
import { setup, origin, required, type Grant } from "./multi-rp-fixture";
it("reuses only a live OP session for a second RP in the same browser", async () => {
  const { a, b, keys, send, start, authorize, exchange, inspect, logout } =
    await setup();

  async function requireLogin(session?: string): Promise<void> {
    const response = await start(b, session);
    expect(response.status).toBe(302);
    const location = required(response.headers.get("Location"));
    expect(location).toMatch(/^\/login\?request=/u);
    const cookie = required(response.headers.get("Set-Cookie")).split(
      ";",
      1,
    )[0];
    const page = await send(location, {
      headers: { Cookie: required(cookie) },
    });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('data-page="user-login"');
  }

  async function redeem(
    g: Grant,
  ): Promise<{ payload: JWTPayload; token: string }> {
    const response = await exchange(g, g.actor);
    expect(response.status).toBe(200);
    const tokens = z
      .object({ access_token: z.string(), id_token: z.string() })
      .parse(await response.json());
    const { payload } = await jwtVerify(tokens.id_token, keys.publicKey, {
      issuer: origin,
      audience: g.actor.rp.clientId,
      algorithms: ["RS256"],
    });
    expect(payload).toMatchObject({
      sub: a.id,
      aud: g.actor.rp.clientId,
      nonce: g.actor.nonce,
    });
    expect(payload.auth_time).toBeTypeOf("number");
    expect(payload.sid).toBeTypeOf("string");
    return { payload, token: tokens.access_token };
  }
  const first = await authorize(a);
  const left = await redeem(first);
  await requireLogin();
  // 秒単位のauth_timeが再発行時刻に置き換わっても検出できるようにする。
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const response = await start(b, first.session);
  expect(response.status).toBe(302);
  const callback = new URL(required(response.headers.get("Location")));
  expect(callback.origin + callback.pathname).toBe(b.rp.redirectUri);
  expect(callback.searchParams.get("state")).toBe(b.rp.clientId);
  const code = required(callback.searchParams.get("code"));
  expect(code === first.code).toBe(false);
  const right = await redeem({ actor: b, code, session: first.session });
  expect(right.payload.auth_time).toBe(left.payload.auth_time);
  expect(right.payload.iat).toBeGreaterThan(Number(left.payload.auth_time));
  expect(right.payload.sid).toBe(left.payload.sid);
  expect(await (await inspect(b, right.token)).json()).toMatchObject({
    active: true,
    sub: a.id,
    aud: b.rp.resourceAudience,
    client_id: b.rp.clientId,
  });
  expect(await (await inspect(a, right.token)).json()).toEqual({
    active: false,
  });
  await logout(first, left.token, b);
  expect(await (await inspect(b, right.token)).json()).toEqual({
    active: false,
  });
  await requireLogin(first.session);
});
