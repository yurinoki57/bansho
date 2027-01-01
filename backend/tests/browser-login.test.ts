import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { jwtVerify } from "jose";
import { z } from "zod";
import { setup, required } from "./multi-rp-fixture";

it("resumes after a weekend only for the opted-in application without resetting authentication or sensitive activity", async () => {
  const { a, b, authorize, start, exchange, keys, inspect } = await setup(true);
  const { session } = await authorize(a);
  const hour = 3600000;
  const then = Date.now() - 60 * hour;
  await env.DB.prepare("DELETE FROM general_session").run();
  await env.DB.prepare(
    "UPDATE browser_login SET authenticated_at_ms=?1,last_used_at_ms=?1,sensitive_used_at_ms=?1",
  )
    .bind(then)
    .run();
  const resume = async (actor: typeof a): Promise<URLSearchParams> =>
    new URL(
      required((await start(actor, session, true)).headers.get("Location")),
    ).searchParams;
  expect((await resume(a)).get("error")).toBe("login_required");
  const code = required((await resume(b)).get("code"));
  const tokens = z
    .object({ access_token: z.string(), id_token: z.string() })
    .parse(await (await exchange({ actor: b, code, session }, b)).json());
  expect(
    (await jwtVerify(tokens.id_token, keys.publicKey)).payload.auth_time,
  ).toBe(Math.floor(then / 1000));
  const last = (): Promise<unknown> =>
    env.DB.prepare("SELECT last_used_at_ms FROM browser_login").first(
      "last_used_at_ms",
    );
  expect(await last()).toBe(then);
  expect(await (await inspect(b, tokens.access_token)).json()).toMatchObject({
    active: true,
  });
  expect(await last()).toBeGreaterThan(then);
  expect(
    await env.DB.prepare(
      "SELECT sensitive_used_at_ms FROM browser_login",
    ).first("sensitive_used_at_ms"),
  ).toBe(then);
  await env.DB.prepare(
    "UPDATE browser_login SET authenticated_at_ms=?1,last_used_at_ms=?1,sensitive_used_at_ms=?1",
  )
    .bind(Date.now() - 72 * hour)
    .run();
  expect((await resume(b)).get("error")).toBe("login_required");
  expect(await (await inspect(b, tokens.access_token)).json()).toEqual({
    active: false,
  });
});

it.each(["idle", "absolute"])(
  "enforces independent RP %s expiry",
  async (kind) => {
    const { a, b, authorize, start, exchange, inspect } = await setup(true, {
      idleSeconds: 60,
      absoluteSeconds: 120,
    });
    const { session } = await authorize(a);
    const resume = async (actor: typeof a): Promise<URLSearchParams> =>
      new URL(
        required((await start(actor, session, true)).headers.get("Location")),
      ).searchParams;
    const code = required((await resume(b)).get("code"));
    const token = z
      .object({ access_token: z.string() })
      .parse(
        await (await exchange({ actor: b, code, session }, b)).json(),
      ).access_token;
    expect(await (await inspect(b, token)).json()).toMatchObject({
      active: true,
    });
    await env.DB.prepare(
      kind === "idle"
        ? "UPDATE rp_session SET started_ms=started_ms-61000,used_ms=used_ms-61000"
        : "UPDATE rp_session SET absolute_ms=absolute_ms-121000",
    ).run();
    expect(await (await inspect(b, token)).json()).toEqual({ active: false });
    expect((await resume(b)).get("error")).toBe("login_required");
    expect((await resume(a)).has("code")).toBe(true);
  },
);
it("applies a registered default authentication age", async () => {
  const { a, b, authorize, start } = await setup(true, undefined, 0);
  const { session } = await authorize(a);
  expect(
    new URL(
      required((await start(b, session, true)).headers.get("Location")),
    ).searchParams.get("error"),
  ).toBe("login_required");
});
