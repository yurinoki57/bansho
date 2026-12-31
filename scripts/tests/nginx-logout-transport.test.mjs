import assert from "node:assert/strict";
import { test } from "node:test";
import transport from "../nginx/logout-transport.mjs";
const id = "11111111-1111-4111-8111-111111111111",
  proof = "A".repeat(43),
  state = "B".repeat(42) + "A",
  token = "C".repeat(42) + "A",
  csrfToken = "D".repeat(42) + "A";
const cookie =
  "__Host-bansho_logout_" + id + "=" + proof + "." + state + "." + csrfToken;
const resource = "https://resource.example.invalid",
  issuer = "https://op.example.invalid";
const json = (value) => ({
  status: 200,
  headersOut: { "Content-Type": "application/json" },
  responseBuffer: Buffer.from(JSON.stringify(value)),
});
function fixture(path, options = {}) {
  const calls = [];
  let response;
  const r = {
    method: options.method || "GET",
    headersIn: {
      Cookie: options.cookie ?? cookie,
      Origin: resource,
      "Content-Type": "application/json",
      ...options.headers,
    },
    headersOut: {},
    requestBuffer: Buffer.from(
      JSON.stringify(options.body ?? { state, csrfToken }),
    ),
    variables: {
      request_uri: path,
      args: path.includes("?") ? path.split("?")[1] : "",
      bansho_issuer: issuer,
      bansho_resource_origin: resource,
      bansho_client_id: "fixture-client",
    },
    return: (status, body) => {
      response = { status, body };
    },
    subrequest: async (path, request) => {
      calls.push({ path, request });
      if (options.fail === path) {
        throw new Error("isolated outage");
      }
      if (path === "/_bansho_rp_auth") {
        return (
          options.auth ?? {
            status: 202,
            rawHeadersOut: [
              ["X-Auth-Request-Access-Token", token],
              ["X-Auth-Request-User", id],
            ],
          }
        );
      }
      if (path === "/_bansho_logout_status") {
        return json({
          kind: "observed",
          status: options.status ?? "ended",
          targetMatches: options.matches ?? true,
          expiresAt: Date.now() + 600000,
        });
      }
      if (path === "/_bansho_logout_complete") {
        return json({ kind: "complete" });
      }
      if (path === "/_bansho_logout_requests") {
        return json({
          kind: "prepared",
          operationId: id,
          browserProof: proof,
          state,
          expiresAt: Date.now() + 600000,
          next:
            issuer +
            "/oidc/logout?client_id=fixture-client&post_logout_redirect_uri=" +
            encodeURIComponent(resource + "/bansho/logout/callback") +
            "&state=" +
            state,
        });
      }
      if (path === "/_bansho_rp_signout") {
        return {
          status: 302,
          rawHeadersOut: [
            ["Location", "/bansho/logout/result?state=" + state],
            [
              "Set-Cookie",
              "__Host-bansho_rp=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0",
            ],
          ],
        };
      }
      throw new Error("Unexpected subrequest");
    },
  };
  return { r, calls, response: () => response };
}
test("fixed entry prepares one operation and never forwards a secret in the redirect URL", async () => {
  const f = fixture("/bansho/logout", { cookie: "__Host-bansho_rp=opaque" });
  await transport.start(f.r);
  assert.equal(f.response().status, 303);
  assert.equal(f.response().body, f.r.headersOut.Location);
  assert.ok(f.r.headersOut.Location.startsWith(issuer + "/oidc/logout?"));
  assert.ok(!f.r.headersOut.Location.includes(proof));
  assert.ok(!f.r.headersOut.Location.includes(token));
  assert.ok(
    f.r.headersOut["Set-Cookie"][0].includes(proof + "." + state + "."),
  );
  assert.equal(f.r.headersOut["Cache-Control"], "no-store");
  assert.equal(f.r.headersOut["Referrer-Policy"], "no-referrer");
});
test("callback relays only validated RP deletion and defers completion to a fresh result request", async () => {
  const f = fixture("/bansho/logout/callback?state=" + state, {
    cookie: cookie + "; __Host-bansho_rp=opaque",
  });
  await transport.callback(f.r);
  assert.equal(f.response().status, 303);
  assert.equal(f.r.headersOut.Location, "/bansho/logout/result?state=" + state);
  assert.equal(f.r.headersOut["Set-Cookie"].length, 1);
  assert.ok(!f.calls.some((c) => c.path === "/_bansho_logout_complete"));
});
test("result marks complete only without the session cookie; transient RP login-CSRF does not authenticate", async () => {
  const f = fixture("/bansho/logout/result?state=" + state, {
    cookie: cookie + "; __Host-bansho_rp_abcdefgh_csrf=transient",
    auth: { status: 401 },
  });
  await transport.completed(f.r);
  assert.equal(f.response().status, 200);
  assert.deepEqual(JSON.parse(f.response().body), { status: "complete" });
  assert.ok(f.r.headersOut["Set-Cookie"][0].endsWith("Max-Age=0"));
  const partial = fixture("/bansho/logout/result?state=" + state, {
    cookie: cookie + "; __Host-bansho_rp=stale",
    auth: { status: 401 },
  });
  await transport.completed(partial.r);
  assert.equal(partial.response().status, 409);
  assert.deepEqual(JSON.parse(partial.response().body), { status: "partial" });
  assert.equal(partial.r.headersOut["Set-Cookie"], undefined);
});
test("another current target keeps its RP cookie and releases only the old operation guard", async () => {
  const f = fixture("/bansho/logout/callback?state=" + state, {
    matches: false,
  });
  await transport.callback(f.r);
  assert.equal(f.response().status, 409);
  assert.deepEqual(JSON.parse(f.response().body), { status: "changed" });
  assert.ok(
    f.r.headersOut["Set-Cookie"].every(
      (cookie) =>
        cookie.startsWith("__Host-bansho_logout_") &&
        cookie.endsWith("Max-Age=0"),
    ),
  );
  assert.ok(!f.calls.some((c) => c.path === "/_bansho_rp_signout"));
});
test("OP unavailable never appears absent or complete", async () => {
  const f = fixture("/bansho/logout/result?state=" + state, {
    fail: "/_bansho_logout_status",
  });
  await transport.completed(f.r);
  assert.equal(f.response().status, 503);
  assert.deepEqual(JSON.parse(f.response().body), { status: "unknown" });
  assert.equal(f.r.headersOut["Set-Cookie"], undefined);
});
test("resume requires same Origin and independent CSRF before any subrequest", async () => {
  for (const options of [
    { headers: { Origin: "https://evil.example.invalid" } },
    { headers: { "Sec-Fetch-Site": "cross-site" } },
    { body: { state, csrfToken: proof } },
    { body: { state, csrfToken, extra: true } },
    { cookie: "" },
  ]) {
    const f = fixture("/bansho/logout/continue", {
      method: "POST",
      ...options,
    });
    await transport.resume(f.r);
    assert.equal(f.response().status, 403);
    assert.equal(f.calls.length, 0);
    assert.equal(f.r.headersOut["Set-Cookie"], undefined);
  }
  const good = fixture("/bansho/logout/continue", { method: "POST" });
  await transport.resume(good.r);
  assert.equal(good.response().status, 200);
  assert.deepEqual(JSON.parse(good.response().body), {
    status: "signout",
    next: "/bansho/logout/result?state=" + state,
  });
});
test("cancel clears only a proven cancelled operation and preserves RP authentication", async () => {
  const f = fixture("/bansho/logout/cancel?state=" + state, {
    status: "cancelled",
  });
  await transport.cancelled(f.r);
  assert.equal(f.response().status, 303);
  assert.equal(f.r.headersOut.Location, "/");
  assert.ok(
    f.r.headersOut["Set-Cookie"][0].startsWith("__Host-bansho_logout_"),
  );
  assert.ok(!f.calls.some((c) => c.path === "/_bansho_rp_signout"));
});
test("malformed/duplicated public state and wrong methods never execute operations", async () => {
  for (const query of [
    "state=bad",
    "state=" + state + "&state=" + state,
    "state=" + state + "&rd=evil",
  ]) {
    const f = fixture("/bansho/logout/callback?" + query);
    await transport.callback(f.r);
    assert.equal(f.response().status, 400);
    assert.equal(f.calls.length, 0);
  }
  const f = fixture("/bansho/logout", { method: "POST" });
  await transport.start(f.r);
  assert.equal(f.response().status, 405);
  assert.equal(f.r.headersOut.Allow, "GET");
  assert.equal(f.calls.length, 0);
});

test("RP absence does not imply a completed OP logout or delete any cookie", async () => {
  const f = fixture("/bansho/logout", { cookie: "", auth: { status: 401 } });
  await transport.start(f.r);
  assert.equal(f.response().status, 200);
  assert.deepEqual(JSON.parse(f.response().body), { status: "absent" });
  assert.equal(f.r.headersOut["Set-Cookie"], undefined);
});
