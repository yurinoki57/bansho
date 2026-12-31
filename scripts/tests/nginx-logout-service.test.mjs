import assert from "node:assert/strict";
import { test } from "node:test";
import service from "../nginx/logout-service.mjs";
const id = "11111111-1111-4111-8111-111111111111",
  proof = "A".repeat(43),
  state = "B".repeat(42) + "A",
  token = "C".repeat(42) + "A";
const cookie =
  "__Host-bansho_logout_" +
  id +
  "=" +
  proof +
  "." +
  state +
  "." +
  ("D".repeat(42) + "A");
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
const json = (value) => ({
  status: 200,
  headersOut: { "Content-Type": "application/json" },
  responseBuffer: Buffer.from(JSON.stringify(value)),
});
function fixture(options = {}) {
  const calls = [];
  const r = {
    headersIn: { Cookie: options.cookie, Authorization: "forged" },
    variables: {
      bansho_issuer: issuer,
      bansho_resource_origin: resource,
      bansho_client_id: client,
    },
    subrequest: async (path, request) => {
      calls.push({ path, request });
      if (options.fail === path) {
        throw new Error("unavailable");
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
      if (path === "/_bansho_logout_requests") {
        return (
          options.prepare ??
          json({
            kind: "prepared",
            operationId: id,
            browserProof: proof,
            state,
            next,
            expiresAt: 601000,
          })
        );
      }
      if (path === "/_bansho_logout_status") {
        return (
          options.status ??
          json({
            kind: "observed",
            status: options.opStatus ?? "ended",
            targetMatches: options.matches ?? true,
            expiresAt: 601000,
          })
        );
      }
      if (path === "/_bansho_logout_complete") {
        return options.complete ?? json({ kind: "complete" });
      }
      if (path === "/_bansho_rp_signout") {
        return {
          status: 302,
          rawHeadersOut: [
            ["Location", "/bansho/logout/result?state=" + state],
            [
              "Set-Cookie",
              "__Host-bansho_rp=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0",
            ],
          ],
        };
      }
      throw new Error("Unexpected internal call");
    },
  };
  return { r, calls };
}
test("preparation uses only the fixed internal RP token and never retries a lost preparation response", async () => {
  const f = fixture();
  const result = await service.prepare(f.r, 1000);
  assert.equal(result.kind, "prepared");
  assert.equal(result.next, next);
  assert.ok(result.cookie.includes(proof + "." + state + "."));
  assert.deepEqual(
    f.calls.map((c) => c.path),
    ["/_bansho_rp_auth", "/_bansho_logout_requests"],
  );
  assert.deepEqual(JSON.parse(f.calls[1].request.body), { accessToken: token });
  const failed = fixture({ fail: "/_bansho_logout_requests" });
  await assert.rejects(service.prepare(failed.r, 1000));
  assert.equal(
    failed.calls.filter((c) => c.path === "/_bansho_logout_requests").length,
    1,
  );
  const absent = fixture({ auth: { status: 401 } });
  assert.deepEqual(await service.prepare(absent.r, 1000), { kind: "absent" });
  assert.equal(absent.calls.length, 1);
});
test("only OP-ended, RP-unconfirmed operations block login; unknown status fails closed", async () => {
  for (const [opStatus, expected] of [
    ["prepared", true],
    ["ended", false],
    ["complete", true],
  ]) {
    const f = fixture({ cookie, opStatus });
    assert.equal(await service.guard(f.r, 1000), expected);
  }
  const expired = fixture({ cookie });
  assert.equal(await service.guard(expired.r, 601000), true);
  const unknown = fixture({ cookie, status: { status: 503, headersOut: {} } });
  await assert.rejects(service.guard(unknown.r, 1000));
  const pending = fixture({ cookie });
  assert.deepEqual(await service.prepare(pending.r, 1000), { kind: "pending" });
  assert.equal(pending.calls.length, 1);
  const limit = fixture({
    cookie: Array.from({ length: 8 }, (_, i) =>
      cookie.replace(id, "11111111-1111-4111-8111-11111111111" + i),
    ).join("; "),
  });
  assert.deepEqual(await service.prepare(limit.r, 1000), { kind: "limit" });
  assert.equal(limit.calls.length, 0);
});
test("sign_out requires OP ended, current target match and a live proven operation", async () => {
  const f = fixture({ cookie: cookie + "; __Host-bansho_rp=opaque" });
  const result = await service.signout(f.r, state, 1000);
  assert.equal(result.kind, "signout");
  assert.equal(result.destination, "/bansho/logout/result?state=" + state);
  assert.equal(result.cookies.length, 1);
  assert.deepEqual(
    f.calls.map((c) => c.path),
    ["/_bansho_rp_auth", "/_bansho_logout_status", "/_bansho_rp_signout"],
  );
  assert.deepEqual(JSON.parse(f.calls[1].request.body), {
    operationId: id,
    browserProof: proof,
    state,
    accessToken: token,
  });
  assert.equal(
    f.calls[2].request.args,
    "rd=" + encodeURIComponent(result.destination),
  );
  assert.ok(!f.calls.some((c) => c.path === "/_bansho_logout_complete"));
  for (const [options, kind, now] of [
    [{ matches: false }, "changed", 1000],
    [{ opStatus: "prepared" }, "not-ended", 1000],
    [{}, "expired", 601000],
  ]) {
    const other = fixture({ cookie, ...options });
    assert.deepEqual(await service.signout(other.r, state, now), { kind });
    assert.ok(!other.calls.some((c) => c.path === "/_bansho_rp_signout"));
  }
  const missing = fixture();
  await assert.rejects(service.signout(missing.r, state, 1000));
  assert.equal(missing.calls.length, 0);
});
test("completion requires a fresh request with no RP cookie and unauthenticated RP plus ended OP", async () => {
  const f = fixture({ cookie, auth: { status: 401 } });
  const result = await service.observe(f.r, state, 1000);
  assert.equal(result.kind, "complete");
  assert.ok(result.cookie.endsWith("Max-Age=0"));
  assert.deepEqual(
    f.calls.map((c) => c.path),
    ["/_bansho_rp_auth", "/_bansho_logout_status", "/_bansho_logout_complete"],
  );
  assert.deepEqual(JSON.parse(f.calls[2].request.body), {
    operationId: id,
    browserProof: proof,
    state,
  });
  for (const options of [
    { auth: { status: 401 }, cookie: cookie + "; __Host-bansho_rp=stale" },
    { cookie },
  ]) {
    const partial = fixture(options);
    assert.deepEqual(await service.observe(partial.r, state, 1000), {
      kind: "partial",
    });
    assert.ok(
      !partial.calls.some((c) => c.path === "/_bansho_logout_complete"),
    );
  }
  const lost = fixture({
    cookie,
    auth: { status: 401 },
    fail: "/_bansho_logout_complete",
  });
  await assert.rejects(service.observe(lost.r, state, 1000));
  assert.equal(
    lost.calls.filter((c) => c.path === "/_bansho_logout_complete").length,
    1,
  );
});
for (const reply of [
  { status: 302, headersOut: { "Content-Type": "application/json" } },
  { status: 200, headersOut: { "Content-Type": "text/html" } },
  {
    status: 200,
    headersOut: { "Content-Type": "application/json" },
    responseBuffer: Buffer.from('{"kind":"observed","kind":"observed"}'),
  },
  {
    status: 200,
    headersOut: { "Content-Type": "application/json" },
    responseBuffer: Buffer.alloc(8193, 32),
  },
]) {
  test("untrusted OP status never authorizes logout or a new login", async () => {
    const f = fixture({ cookie, status: reply });
    await assert.rejects(service.signout(f.r, state, 1000));
    assert.ok(!f.calls.some((c) => c.path === "/_bansho_rp_signout"));
    const other = fixture({ cookie, status: reply });
    await assert.rejects(service.guard(other.r, 1000));
  });
}
