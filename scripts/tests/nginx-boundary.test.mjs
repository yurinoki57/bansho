import assert from "node:assert/strict";
import { test } from "node:test";
import boundary from "../nginx/boundary.mjs";
const { allowedPage, parseQuery, filterCookies, callbackQuery } = boundary;
import { validateNginxConfig, renderNginxConfig } from "../nginx/config.mjs";
const pages = { "/": [], "/reports/monthly": ["view"] };
test("return paths are exact registered pages with unique bounded query values", () => {
  assert.ok(allowedPage("/", pages));
  assert.ok(allowedPage("/reports/monthly?view=%E6%9C%88", pages));
  for (const value of [
    "https://other.example.invalid/",
    "//other.example.invalid/",
    "/api/data",
    "/reports/monthly?token=secret",
    "/reports/monthly?view=one&view=two",
    "/reports/monthly?view=%ff",
    "/reports/monthly?view=%00",
    "/reports/monthly?view=%0d%0a",
    "/reports/monthly?view=" + "a".repeat(257),
    "/reports/monthly#frag",
    "/reports/../reports/monthly",
    "/reports/%6donthly",
    "/reports//monthly",
    "/reports/monthly\\evil",
    "/reports/monthly?view=one%26token%3Dsecret&token=bad",
  ]) {
    assert.equal(
      allowedPage(value, pages),
      false,
      "Unsafe return path must be rejected",
    );
  }
  assert.throws(() => parseQuery("rd=one&%72d=two", 4096));
});
test("RP, OP and application cookies remain separate, including chunk and request-CSRF names", () => {
  const text =
    "app=visible; __Host-bansho_rp=opaque; __Host-bansho_rp_0=chunk; __Host-bansho_rp_abcdefgh_csrf=csrf; __Host-bansho_user_session=op; __Host-bansho_admin_session=admin";
  assert.equal(
    filterCookies(text, true),
    "__Host-bansho_rp=opaque; __Host-bansho_rp_0=chunk; __Host-bansho_rp_abcdefgh_csrf=csrf",
  );
  assert.equal(filterCookies(text, false), "app=visible");
  assert.equal(
    filterCookies("__Host-bansho_rp=one; __Host-bansho_rp=two", true),
    "",
  );
  assert.equal(
    filterCookies("__Host-bansho_rp=one\r\nX-Forged: value", true),
    "",
  );
  assert.equal(filterCookies("broken", false), "");
});
test("callback boundary only accepts fixed issuer and unambiguous standard query", () => {
  const issuer = "https://op.example.invalid",
    query =
      "code=" +
      "A".repeat(43) +
      "&state=opaque&iss=" +
      encodeURIComponent(issuer);
  callbackQuery(query, issuer);
  callbackQuery(
    "error=access_denied&state=opaque&iss=" + encodeURIComponent(issuer),
    issuer,
  );
  for (const invalid of [
    query + "&state=other",
    query + "&error=access_denied",
    query + "&token=secret",
    query.replace("state=opaque", "state="),
    query.replace(
      encodeURIComponent(issuer),
      encodeURIComponent("https://other.example.invalid"),
    ),
    query.replace("code=" + "A".repeat(43), "code=short"),
  ]) {
    assert.throws(() => callbackQuery(invalid, issuer));
  }
});
function request(overrides = {}) {
  let status;
  const r = {
    method: "GET",
    headersIn: { "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" },
    headersOut: {},
    variables: {
      request_uri: "/reports/monthly?view=one",
      bansho_pages: JSON.stringify(pages),
      bansho_issuer: "https://op.example.invalid",
    },
    return: (value) => {
      status = value;
    },
    ...overrides,
  };
  return { r, status: () => status };
}
test("only unauthenticated registered page navigations get a login redirect", () => {
  const good = request();
  boundary.login(good.r);
  assert.equal(good.status(), 302);
  assert.equal(
    good.r.headersOut.Location,
    "/oauth2/start?rd=%2Freports%2Fmonthly%3Fview%3Done",
  );
  for (const patch of [
    { method: "POST" },
    { headersIn: {} },
    { headersIn: { "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "document" } },
    {
      variables: {
        bansho_pages: JSON.stringify(pages),
        request_uri: "/api/private",
      },
    },
  ]) {
    const item = request(patch);
    boundary.login(item.r);
    assert.equal(item.status(), 401);
    assert.equal(item.r.headersOut.Location, undefined);
  }
});
test("unsafe RP callback location never releases a session Cookie", async () => {
  const item = request();
  item.r.variables.request_uri = "/oauth2/callback?test";
  item.r.variables.args =
    "code=" +
    "A".repeat(43) +
    "&state=opaque&iss=https%3A%2F%2Fop.example.invalid";
  item.r.subrequest = async () => ({
    status: 302,
    rawHeadersOut: [
      ["Location", "/api/private"],
      [
        "Set-Cookie",
        "__Host-bansho_rp=opaque; Path=/; Secure; HttpOnly; SameSite=Lax",
      ],
    ],
  });
  await boundary.callback(item.r);
  assert.equal(item.status(), 400);
  assert.equal(item.r.headersOut["Set-Cookie"], undefined);
});
test("successful callback relays only a standard RP cookie and allowed relative location", async () => {
  const item = request();
  item.r.variables.request_uri = "/oauth2/callback?test";
  item.r.variables.args =
    "code=" +
    "A".repeat(43) +
    "&state=opaque&iss=https%3A%2F%2Fop.example.invalid";
  item.r.subrequest = async () => ({
    status: 302,
    rawHeadersOut: [
      ["Location", "/reports/monthly?view=one"],
      [
        "Set-Cookie",
        "__Host-bansho_rp=opaque; Path=/; Secure; HttpOnly; SameSite=Lax",
      ],
    ],
  });
  await boundary.callback(item.r);
  assert.equal(item.status(), 302);
  assert.ok(item.r.headersOut["Set-Cookie"]);
  const invalid = request();
  invalid.r.variables = { ...item.r.variables };
  invalid.r.subrequest = async () => ({
    status: 302,
    rawHeadersOut: [
      ["Location", "/"],
      [
        "Set-Cookie",
        "__Host-bansho_rp=opaque; Domain=other; Path=/; Secure; HttpOnly",
      ],
    ],
  });
  await boundary.callback(invalid.r);
  assert.equal(invalid.status(), 503);
  assert.equal(invalid.r.headersOut["Set-Cookie"], undefined);
});
const settings = {
  version: 1,
  rpSettingsFile: "/private/rp.json",
  resourceCertificateFile: "/private/cert",
  resourceKeyFile: "/private/key",
  bridgeCertificateFile: "/private/cert",
  bridgeKeyFile: "/private/key",
  opCaFile: "/private/ca",
  resourceBind: "127.0.0.1",
  upstreamOrigin: "http://127.0.0.1:9000",
  upstreamCaFile: "/private/ca",
  pages,
  applicationHeaders: ["Content-Type", "X-CSRF-Token"],
  accessClientIdFile: "/private/access-id",
  accessClientSecretFile: "/private/access-secret",
};
test("nginx private settings reject injection and reserved app headers", () => {
  assert.equal(validateNginxConfig(settings), settings);
  for (const patch of [
    { extra: true },
    { resourceBind: "user-input" },
    { upstreamOrigin: "http://other.example.invalid" },
    { upstreamOrigin: "https://op.example.invalid/path" },
    { resourceKeyFile: "relative" },
    { pages: { "/../": [] } },
    { pages: { "/": ["token"] } },
    { applicationHeaders: ["Authorization"] },
    { applicationHeaders: ["Cookie"] },
    { applicationHeaders: ["CF-Access-Client-Secret"] },
    { applicationHeaders: ["X-Forwarded-Host"] },
    { applicationHeaders: ["Content-Type", "content-type"] },
  ]) {
    assert.throws(() => validateNginxConfig({ ...settings, ...patch }));
  }
});
test("rendered nginx configuration fixes TLS targets, retry boundary and internal checks", () => {
  const text = renderNginxConfig(
    {
      settings,
      rp: {
        resourceOrigin: "https://resource.example.invalid",
        issuer: "https://op.example.invalid",
        bridgeOrigin: "https://localhost:9443",
        listenPort: 4180,
        clientId: "sample",
        resourceAudience: "resource",
        providerCaFile: "/private/ca",
      },
    },
    "/private/generated",
  );
  for (const expected of [
    "auth_request /_bansho_check;",
    "proxy_ssl_verify on;",
    "listen [::1]:9443 ssl default_server;",
    "if ($bansho_basic = 0) { return 401; }",
    "proxy_next_upstream off;",
    "proxy_pass_request_headers off;",
    "proxy_intercept_errors off;",
    "proxy_set_header Cookie $bansho_app_cookie;",
    "listen 127.0.0.1:9443 ssl default_server;",
  ]) {
    assert.ok(text.includes(expected), expected);
  }
  assert.ok(text.includes("300 301 302 303 304 305 306"));
  const rpAuthLocation = text
    .split("location = /_bansho_rp_auth {")[1]
    .split("location = /_bansho_rp_start")[0];
  assert.ok(
    !rpAuthLocation.includes("proxy_hide_header X-Auth-Request-Access-Token"),
  );
  assert.ok(!text.includes("satisfy any"));
  assert.ok(!text.includes("Bearer "));
});

test("nginx v2 separates the fixed public HTTPS Origin from a LAN TLS listener", () => {
  const v2 = validateNginxConfig({
    ...settings,
    version: 2,
    resourceBind: "192.0.2.10",
    resourceListenPort: 8443,
  });
  const text = renderNginxConfig(
    {
      settings: v2,
      rp: {
        resourceOrigin: "https://resource.example.invalid",
        issuer: "https://op.example.invalid",
        bridgeOrigin: "https://localhost:9443",
        listenPort: 4180,
        clientId: "sample",
        resourceAudience: "resource",
        providerCaFile: "/private/ca",
      },
    },
    "/private/generated",
  );
  assert.ok(text.includes("listen 192.0.2.10:8443 ssl;"));
  assert.ok(!text.includes("listen 192.0.2.10:8443 ssl default_server"));
  assert.ok(
    text.includes(
      'proxy_set_header X-Forwarded-Host "resource.example.invalid";',
    ),
  );
  for (const patch of [
    { version: 1 },
    { resourceListenPort: 0 },
    { resourceListenPort: 65536 },
    { resourceBind: "host.example.invalid" },
    { resourceBind: "224.0.0.1" },
  ]) {
    assert.throws(() => validateNginxConfig({ ...v2, ...patch }));
  }
});

for (const checked of [204, 401, 503]) {
  test(
    "enabled logout callback checks candidate cookies before relaying: " +
      checked,
    async () => {
      const item = request();
      item.r.variables.bansho_logout_enabled = "1";
      item.r.variables.bansho_client_id = "fixture-client";
      item.r.variables.bansho_audience = "fixture-resource";
      item.r.variables.request_uri = "/oauth2/callback?test";
      item.r.variables.args =
        "code=" +
        "A".repeat(43) +
        "&state=opaque&iss=https%3A%2F%2Fop.example.invalid";
      item.r.headersIn.Cookie = "app=visible; __Host-bansho_rp=old";
      const calls = [],
        subject = "11111111-1111-4111-8111-111111111111";
      item.r.subrequest = async (path) => {
        calls.push(path);
        if (path === "/_bansho_rp_candidate_auth") {
          return checked === 204
            ? {
                status: 202,
                rawHeadersOut: [
                  ["X-Auth-Request-Access-Token", "A".repeat(43)],
                  ["X-Auth-Request-User", subject],
                ],
              }
            : { status: checked };
        }
        if (path === "/_bansho_introspect") {
          return {
            status: 200,
            headersOut: { "Content-Type": "application/json" },
            responseBuffer: Buffer.from(
              JSON.stringify({
                active: true,
                client_id: "fixture-client",
                sub: subject,
                aud: "fixture-resource",
                scope: "openid profile",
                exp: Math.floor(Date.now() / 1000) + 60,
              }),
            ),
          };
        }
        return {
          status: 302,
          rawHeadersOut: [
            ["Location", "/"],
            [
              "Set-Cookie",
              "__Host-bansho_rp=new; Path=/; Secure; HttpOnly; SameSite=Lax",
            ],
          ],
        };
      };
      await boundary.callback(item.r);
      assert.deepEqual(
        calls,
        checked === 204
          ? [
              "/_bansho_rp_callback",
              "/_bansho_rp_candidate_auth",
              "/_bansho_introspect",
            ]
          : ["/_bansho_rp_callback", "/_bansho_rp_candidate_auth"],
      );
      assert.equal(
        item.r.variables.bansho_candidate_cookie,
        "__Host-bansho_rp=new",
      );
      assert.equal(item.status(), checked === 204 ? 302 : checked);
      assert.equal(Boolean(item.r.headersOut["Set-Cookie"]), checked === 204);
    },
  );
}
test("logout generation is optional, reserves only its own public paths and fixes internal APIs", () => {
  const rp = {
    issuer: "https://op.example.invalid",
    resourceOrigin: "https://resource.example.invalid",
    bridgeOrigin: "https://localhost:9443",
    listenPort: 4180,
    clientId: "fixture-client",
    resourceAudience: "fixture-resource",
    providerCaFile: "/private/ca",
  };
  const plain = renderNginxConfig({ settings, rp }, "/private/output");
  assert.ok(!plain.includes("js_content logout.start"));
  const enabled = { ...settings, logoutEnabled: true };
  assert.equal(validateNginxConfig(enabled), enabled);
  assert.throws(() =>
    validateNginxConfig({ ...settings, logoutEnabled: "true" }),
  );
  assert.throws(() =>
    validateNginxConfig({ ...enabled, pages: { "/bansho/logout": [] } }),
  );
  const text = renderNginxConfig({ settings: enabled, rp }, "/private/output");
  for (const value of [
    "js_content logout.start",
    "js_content logout.completed",
    "/_bansho_logout_status",
    "/oauth2/sign_out$is_args$args",
    "/_bansho_rp_candidate_auth",
    "Content-Type application/json",
  ]) {
    assert.ok(text.includes(value));
  }
});
