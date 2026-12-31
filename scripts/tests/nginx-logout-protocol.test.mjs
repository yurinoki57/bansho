import assert from "node:assert/strict";
import { test } from "node:test";
import logout from "../nginx/logout-protocol.mjs";
const id = "11111111-1111-4111-8111-111111111111",
  proof = "A".repeat(43),
  state = "B".repeat(42) + "A";
const csrfToken = "D".repeat(42) + "A";
const op = { operationId: id, browserProof: proof, state, csrfToken };
const cookie =
  "__Host-bansho_logout_" + id + "=" + proof + "." + state + "." + csrfToken;
const issuer = "https://op.example.invalid",
  resource = "https://resource.example.invalid",
  client = "fixture-client";
const next =
  issuer +
  "/oidc/logout?client_id=" +
  client +
  "&post_logout_redirect_uri=" +
  encodeURIComponent(resource + "/bansho/logout/callback") +
  "&state=" +
  state;
test("RP operation cookies are bounded, unambiguous, independent and never used as RP authentication", () => {
  assert.deepEqual(
    logout.operations("app=value; " + cookie + "; __Host-bansho_rp=opaque"),
    [op],
  );
  assert.deepEqual(logout.operations(undefined), []);
  assert.equal(
    logout.operationCookie(op),
    cookie + "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=600",
  );
  assert.equal(
    logout.operationCookie(op, true),
    "__Host-bansho_logout_" +
      id +
      "=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0",
  );
  for (const text of [
    cookie + "; " + cookie,
    cookie.replace(proof + ".", state + "."),
    cookie + "\r\nX:bad",
    cookie.replace(id, "bad"),
    cookie + "x",
    "broken",
    "app=one; app=two",
    "x=" + "a".repeat(32768),
  ]) {
    assert.throws(() => logout.operations(text));
  }
  const eight = Array.from({ length: 8 }, (_, i) =>
    cookie.replace(id, "11111111-1111-4111-8111-11111111111" + i),
  ).join("; ");
  assert.equal(logout.operations(eight).length, 8);
  assert.throws(() =>
    logout.operations(
      eight + "; " + cookie.replace(id, "11111111-1111-4111-8111-111111111118"),
    ),
  );
});
test("prepared operation accepts only the fixed OP/client/callback and valid ten-minute result", () => {
  const data = {
    kind: "prepared",
    operationId: id,
    browserProof: proof,
    state,
    next,
    expiresAt: 601000,
  };
  assert.deepEqual(logout.prepared(data, issuer, resource, client, 1000), {
    operationId: id,
    browserProof: proof,
    state,
    next,
  });
  for (const patch of [
    { extra: true },
    { kind: "complete" },
    { state: proof },
    { browserProof: state },
    { expiresAt: 1000 },
    { expiresAt: 601001 },
    { next: next.replace(issuer, "https://evil.example.invalid") },
    { next: next + "&rd=evil" },
    { next: next + "#fragment" },
    { next: next.replace(client, "other") },
    { next: next.replace("%2Fbansho%2Flogout%2Fcallback", "%2Fother") },
    { next: next + "&state=" + state },
    { operationId: "bad" },
  ]) {
    assert.throws(() =>
      logout.prepared({ ...data, ...patch }, issuer, resource, client, 1000),
    );
  }
});
test("status responses and public callback state cannot be used as operation proof", () => {
  const data = {
    kind: "observed",
    status: "ended",
    targetMatches: true,
    expiresAt: 1,
  };
  assert.deepEqual(logout.observation(data), data);
  for (const patch of [
    { status: "unknown" },
    { kind: "complete" },
    { targetMatches: "true" },
    { expiresAt: 1.5 },
    { extra: true },
  ]) {
    assert.throws(() => logout.observation({ ...data, ...patch }));
  }
  assert.equal(logout.stateQuery("state=" + state), state);
  assert.deepEqual(logout.selectOperation(cookie, state), op);
  for (const text of [
    "state=" + state + "&rd=evil",
    "state=" + state + "&state=" + state,
    "state=short",
    "state=%ff",
  ]) {
    assert.throws(() => logout.stateQuery(text));
  }
  assert.throws(() => logout.selectOperation(undefined, state));
  assert.throws(() => logout.selectOperation(cookie, proof));
});
test("only standard RP authentication yields the target access token", () => {
  const reply = {
    status: 202,
    rawHeadersOut: [
      ["X-Auth-Request-Access-Token", proof],
      ["X-Auth-Request-User", id],
    ],
  };
  assert.deepEqual(logout.rpIdentity(reply), {
    accessToken: proof,
    subject: id,
  });
  assert.equal(logout.rpIdentity({ status: 401 }), null);
  for (const r of [
    { ...reply, status: 200 },
    {
      ...reply,
      rawHeadersOut: [
        ...reply.rawHeadersOut,
        ["x-auth-request-access-token", proof],
      ],
    },
    {
      ...reply,
      rawHeadersOut: [
        ["X-Auth-Request-Access-Token", "bad"],
        ["X-Auth-Request-User", id],
      ],
    },
  ]) {
    assert.throws(() => logout.rpIdentity(r));
  }
});
test("RP sign-out relays only complete deletion of owned cookies to a fixed result path", () => {
  const destination = "/bansho/logout/result?state=" + state;
  const deletion = (name) =>
    name + "=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax";
  const values = [deletion("__Host-bansho_rp"), deletion("__Host-bansho_rp_0")];
  const reply = {
    status: 302,
    rawHeadersOut: [
      ["Location", destination],
      ...values.map((v) => ["Set-Cookie", v]),
    ],
  };
  const current = "__Host-bansho_rp=opaque; __Host-bansho_rp_0=chunk";
  assert.deepEqual(logout.deletionCookies(reply, destination, current), values);
  for (const r of [
    { ...reply, status: 200 },
    {
      ...reply,
      rawHeadersOut: [
        ["Location", "https://evil.example.invalid"],
        ...[values[0]].map((v) => ["Set-Cookie", v]),
      ],
    },
    {
      ...reply,
      rawHeadersOut: [
        ["Location", destination],
        ["Set-Cookie", values[0]],
      ],
    },
    {
      ...reply,
      rawHeadersOut: [...reply.rawHeadersOut, ["Set-Cookie", deletion("app")]],
    },
  ]) {
    assert.throws(() => logout.deletionCookies(r, destination, current));
  }
  for (const bad of [
    values[0].replace("=;", "=opaque;"),
    values[0].replace("; Secure", ""),
    values[0].replace("Max-Age=0", "Max-Age=600"),
    values[0].replace("Max-Age=0", "Max-Age=600") +
      "; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    values[0] + "; Domain=resource.example.invalid",
    values[0] + "; Path=/other",
    values[0] + "\r\nX:bad",
  ]) {
    assert.throws(() =>
      logout.deletionCookies(
        {
          status: 302,
          rawHeadersOut: [
            ["Location", destination],
            ["Set-Cookie", bad],
          ],
        },
        destination,
        "__Host-bansho_rp=opaque",
      ),
    );
  }
});
