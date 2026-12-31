import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import auth from "../nginx/auth.mjs";

const token = randomBytes(32).toString("base64url");
const subject = randomUUID();
const claims = () => ({
  active: true,
  client_id: "test-client",
  sub: subject,
  aud: "test-resource",
  scope: "openid profile",
  exp: Math.floor(Date.now() / 1000) + 60,
});
const rpReply = () => ({
  status: 202,
  rawHeadersOut: [
    ["X-Auth-Request-Access-Token", token],
    ["X-Auth-Request-User", subject],
  ],
});
const opReply = () => ({
  status: 200,
  rawHeadersOut: [["Content-Type", "application/json"]],
  headersOut: { "Content-Type": "application/json" },
  responseBuffer: Buffer.from(JSON.stringify(claims())),
});
async function check({ rp = rpReply(), op = opReply(), variables } = {}) {
  const calls = [];
  let status;
  await auth.verify({
    variables: variables ?? {
      bansho_client_id: "test-client",
      bansho_audience: "test-resource",
    },
    headersIn: {
      "X-Auth-Request-User": "forged",
      Authorization: "Bearer forged",
    },
    requestText: "private original body",
    args: { token: "forged" },
    subrequest: async (path, options) => {
      calls.push({ path, options });
      const reply = calls.length === 1 ? rp : op;
      if (reply instanceof Error) {
        throw reply;
      }
      return reply;
    },
    return: (value) => {
      assert.equal(status, undefined);
      status = value;
    },
  });
  return { status, calls };
}

test("only verified RP token enters fixed POST body, independent of incoming headers/query/body", async () => {
  const { status, calls } = await check();
  assert.equal(status, 204);
  assert.deepEqual(calls, [
    {
      path: "/_bansho_rp_auth",
      options: { method: "GET", args: "", body: "" },
    },
    {
      path: "/_bansho_introspect",
      options: {
        method: "POST",
        args: "",
        body: `token=${token}&token_type_hint=access_token`,
      },
    },
  ]);
});
for (const status of [200, 201, 204, 301, 302, 400, 429, 500, 503]) {
  test(`RP ${status} fails closed without introspection`, async () => {
    const value = await check({ rp: { ...rpReply(), status } });
    assert.equal(value.status, 503);
    assert.equal(value.calls.length, 1);
  });
}
for (const status of [401, 403]) {
  test(`RP ${status} refuses without introspection`, async () => {
    const value = await check({ rp: { ...rpReply(), status } });
    assert.equal(value.status, status);
    assert.equal(value.calls.length, 1);
  });
}
for (const [name, mutate] of [
  ["missing token", (rp) => rp.rawHeadersOut.shift()],
  [
    "duplicate token",
    (rp) => rp.rawHeadersOut.push(["x-auth-request-access-token", token]),
  ],
  [
    "duplicate subject",
    (rp) => rp.rawHeadersOut.push(["x-auth-request-user", subject]),
  ],
  [
    "noncanonical token",
    (rp) => {
      rp.rawHeadersOut[0][1] = "a".repeat(42) + "B";
    },
  ],
  [
    "newline token",
    (rp) => {
      rp.rawHeadersOut[0][1] = "a".repeat(42) + "\n";
    },
  ],
  [
    "nonUUID subject",
    (rp) => {
      rp.rawHeadersOut[1][1] = "arbitrary";
    },
  ],
]) {
  test(`RP ${name} fails closed`, async () => {
    const rp = rpReply();
    mutate(rp);
    const value = await check({ rp });
    assert.equal(value.status, 503);
    assert.equal(value.calls.length, 1);
  });
}
for (const [name, patch, expected] of [
  ["inactive", { active: false }, 401],
  ["wrong client", { client_id: "other" }, 403],
  ["wrong resource", { aud: "other" }, 403],
  ["wrong subject", { sub: randomUUID() }, 403],
  ["expired", { exp: Math.floor(Date.now() / 1000) }, 401],
  ["missing openid", { scope: "profile" }, 403],
  ["unknown scope", { scope: "openid email" }, 403],
  ["duplicate scope", { scope: "openid openid" }, 403],
  ["invalid whitespace", { scope: "openid\tprofile" }, 403],
  ["string active", { active: "true" }, 503],
  ["array audience", { aud: ["test-resource"] }, 503],
  ["string expiry", { exp: "9999999999" }, 503],
  ["fractional expiry", { exp: 9999999999.1 }, 503],
  ["unsafe expiry", { exp: 1e30 }, 503],
  ["missing subject", { sub: undefined }, 503],
  ["openid only", { scope: "openid" }, 204],
  ["extension claims", { extension: { items: [{ a: '{}"' }, { a: 2 }] } }, 204],
]) {
  test(`introspection ${name}`, async () => {
    const op = opReply();
    op.responseBuffer = Buffer.from(JSON.stringify({ ...claims(), ...patch }));
    assert.equal((await check({ op })).status, expected);
  });
}
for (const text of [
  "null",
  "[]",
  "{}",
  "{",
  '{"active":false,"active":true}',
  '{"active":false,"act\\u0069ve":true}',
  '{"active":false,"ext":{"a":1,"a":2}}',
  '{"active":true,"__proto__":1,"__proto__":2}',
]) {
  test(`malformed/ambiguous JSON ${text}`, async () => {
    assert.equal(
      (await check({ op: { ...opReply(), responseBuffer: Buffer.from(text) } }))
        .status,
      503,
    );
  });
}
for (const [name, op] of [
  ["HTML", { ...opReply(), headersOut: { "Content-Type": "text/html" } }],
  ["redirect", { ...opReply(), status: 302 }],
  ["unknown success", { ...opReply(), status: 204 }],
  ["OP unavailable", { ...opReply(), status: 503 }],
  ["UTF8", { ...opReply(), responseBuffer: Buffer.from([0xc0, 0xaf]) }],
  [
    "BOM",
    {
      ...opReply(),
      responseBuffer: Buffer.concat([
        Buffer.from([239, 187, 191]),
        opReply().responseBuffer,
      ]),
    },
  ],
  [
    "oversized",
    { ...opReply(), responseBuffer: Buffer.from(" ".repeat(8193)) },
  ],
  ["missing buffer", { ...opReply(), responseBuffer: undefined }],
  ["network exception", new Error("private transport detail")],
]) {
  test(`introspection ${name} fails closed`, async () => {
    assert.equal((await check({ op })).status, 503);
  });
}
test("invalid configuration stops before any request; RP exception fails closed", async () => {
  for (const value of ["", "bad.id", "bad\n", "a".repeat(65), undefined]) {
    const result = await check({
      variables: { bansho_client_id: value, bansho_audience: "test-resource" },
    });
    assert.equal(result.status, 503);
    assert.equal(result.calls.length, 0);
  }
  assert.equal(
    (await check({ rp: new Error("private RP detail") })).status,
    503,
  );
});
test("no positive cache across consecutive requests", async () => {
  assert.equal((await check()).status, 204);
  const op = opReply();
  op.responseBuffer = Buffer.from('{"active":false}');
  const second = await check({ op });
  assert.equal(second.status, 401);
  assert.equal(second.calls.length, 2);
});

test("response filter retains complete small bodies and the final flag", () => {
  const chunks = [];
  const r = {
    headersOut: { "Content-Length": "4", "Content-Type": "application/json" },
    variables: {},
    sendBuffer: (data, flags) =>
      chunks.push({ data: Buffer.from(data), flags }),
  };
  auth.beginResponse(r);
  assert.equal(r.headersOut["Content-Length"], undefined);
  assert.equal(r.headersOut["Content-Type"], "application/json");
  auth.limitResponse(r, Buffer.from("{}"), { last: false });
  auth.limitResponse(r, Buffer.from("  "), { last: true });
  assert.equal(
    Buffer.concat(chunks.map((chunk) => chunk.data)).toString(),
    "{}  ",
  );
  assert.equal(chunks[1].flags.last, true);
});
test("response filter preserves an oversize marker across chunks without exceeding subrequest memory limit", () => {
  const chunks = [];
  const r = {
    headersOut: {},
    variables: {},
    sendBuffer: (data, flags) =>
      chunks.push({ data: Buffer.from(data), flags }),
  };
  auth.beginResponse(r);
  auth.limitResponse(r, Buffer.alloc(8000, 32), { last: false });
  auth.limitResponse(r, Buffer.alloc(10000, 32), { last: false });
  auth.limitResponse(r, Buffer.alloc(10000, 32), { last: true });
  assert.equal(Buffer.concat(chunks.map((chunk) => chunk.data)).length, 8193);
  assert.equal(chunks[2].data.length, 0);
  assert.equal(chunks[2].flags.last, true);
});
