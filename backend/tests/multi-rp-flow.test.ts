import { expect, it } from "vitest";
import { jwtVerify } from "jose";
import { z } from "zod";
import { createHash } from "node:crypto";
import { setup, origin, type Actor, type Grant } from "./multi-rp-fixture";
it("keeps two concurrent RP flows isolated from authorization through logout", async () => {
  const { a, b, keys, send, authorize, exchange, inspect, logout } =
    await setup();
  for (const uri of [
    b.rp.redirectUri,
    "https://unregistered.example.test/oauth2/callback",
  ]) {
    const invalid = await send(
      "/oidc/authorize?" +
        new URLSearchParams({
          client_id: a.rp.clientId,
          redirect_uri: uri,
          response_type: "code",
          scope: "openid",
          code_challenge_method: "S256",
          code_challenge: createHash("sha256")
            .update(a.verifier)
            .digest("base64url"),
        }).toString(),
    );
    expect(invalid.status).toBe(400);
    expect(invalid.headers.has("Location")).toBe(false);
  }
  const [first, second] = await Promise.all([authorize(a), authorize(b)]);
  expect(await (await exchange(first, b)).json()).toEqual({
    error: "invalid_grant",
  });
  expect(await (await exchange(second, b, a.secret)).json()).toEqual({
    error: "invalid_client",
  });
  async function use(g: Grant, other: Actor): Promise<string> {
    const { actor } = g;
    const result = await exchange(g, actor);
    expect(result.status).toBe(200);
    const { access_token: access, id_token: id } = z
      .object({ access_token: z.string(), id_token: z.string() })
      .parse(await result.json());
    expect(
      (
        await jwtVerify(id, keys.publicKey, {
          issuer: origin,
          audience: actor.rp.clientId,
        })
      ).payload,
    ).toMatchObject({ sub: actor.id, nonce: actor.nonce });
    expect(await (await inspect(other, access)).json()).toEqual({
      active: false,
    });
    expect(await (await inspect(actor, access)).json()).toMatchObject({
      active: true,
      client_id: actor.rp.clientId,
      aud: actor.rp.resourceAudience,
      sub: actor.id,
      scope: "openid profile",
    });
    expect(
      await (
        await send("/oidc/userinfo", {
          headers: { Authorization: "Bearer " + access },
        })
      ).json(),
    ).toMatchObject({ sub: actor.id, preferred_username: actor.rp.clientId });
    return access;
  }
  const [left, right] = await Promise.all([use(first, b), use(second, a)]);
  await logout(first, left, b);
  expect(await (await inspect(b, right)).json()).toMatchObject({
    active: true,
    sub: b.id,
  });
  await logout(second, right, a);
});

it("isolates the third RP on a shared origin across callback selection, reauthentication and logout", async () => {
  const {
    a,
    c,
    authorize,
    start,
    exchange,
    inspect,
    logout,
    loginAndContinue,
  } = await setup(false, undefined, undefined, true);
  const wrong = { ...c, rp: { ...c.rp, redirectUri: a.rp.redirectUri } };
  const denied = await start(wrong);
  expect(denied.status).toBe(400);
  expect(denied.headers.has("Location")).toBe(false);
  const grant = await authorize(c);
  const alternate = {
    ...c,
    rp: { ...c.rp, redirectUri: a.rp.resourceOrigin + "/c/first" },
  };
  expect(await (await exchange(grant, alternate)).json()).toEqual({
    error: "invalid_grant",
  });
  const token = async (g: Grant): Promise<string> =>
    z
      .object({ access_token: z.string() })
      .parse(await (await exchange(g, g.actor)).json()).access_token;
  const old = await token(grant);
  expect(await (await inspect(a, old)).json()).toEqual({ active: false });
  expect(await (await inspect(c, old)).json()).toMatchObject({ active: true });
  const { session, continuation } = await loginAndContinue(c, grant.session);
  const code = new URL(
    continuation.headers.get("Location") ?? "",
  ).searchParams.get("code");
  if (!code) {
    throw new Error("Missing code");
  }
  const current = { actor: c, session, code };
  const access = await token(current);
  expect(await (await inspect(c, old)).json()).toEqual({ active: false });
  const shared = new URL(
    (await start(a, session, true)).headers.get("Location") ?? "",
  ).searchParams.get("code");
  if (!shared) {
    throw new Error("Missing shared code");
  }
  const sibling = await token({ actor: a, session, code: shared });
  expect(await (await inspect(a, sibling)).json()).toMatchObject({
    active: true,
  });
  await logout(current, access, a);
  expect(await (await inspect(a, sibling)).json()).toEqual({ active: false });
});
