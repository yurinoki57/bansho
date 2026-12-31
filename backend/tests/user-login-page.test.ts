import { expect, it } from "vitest";
import { getGeneralLogin } from "../src/adapter/inbound/http/user-login/get";
import { postGeneralLogin } from "../src/adapter/inbound/http/user-login/post";
import type {
  PrepareGeneralLogin,
  PrepareGeneralLoginResult,
} from "../src/application/ports/inbound/prepare-general-login";
const origin = "https://op.example.invalid",
  id = crypto.randomUUID();
function request(path = "/login?request=" + id, method = "GET"): Request {
  return new Request(origin + path, { method });
}
function port(value: PrepareGeneralLoginResult): PrepareGeneralLogin {
  return { execute: () => Promise.resolve(value) };
}
it("renders only confirmed prepared fields, escaping names and keeping bootstrap non-cacheable", async () => {
  const result = await getGeneralLogin(
    request(),
    origin,
    port({
      kind: "prepared",
      displayName: '<app>"',
      resourceOrigin: "https://resource.example.invalid",
      requestId: "test-request",
      csrfToken: "test-proof",
      expiresAt: 100,
      expiredSession: true,
    }),
  );
  const html = await result.text();
  expect(html).toContain('data-page="user-login"');
  expect(html).toContain("&lt;app&gt;&quot;");
  expect(html).toContain('data-reason="expired"');
  expect(html).toContain(`data-authorization-request-id="${id}"`);
  expect(result.headers.get("Cache-Control")).toBe("no-store");
});
it("only verified expiry includes recovery context; invalid/unavailable responses contain no form proof or target", async () => {
  for (const kind of ["invalid", "unavailable"] as const) {
    const result = await getGeneralLogin(request(), origin, port({ kind }));
    const html = await result.text();
    expect(result.status).toBe(kind === "invalid" ? 400 : 503);
    expect(html).not.toContain("data-resource-origin");
    expect(html).not.toContain("data-csrf-token");
  }
  const result = await getGeneralLogin(
    request(),
    origin,
    port({
      kind: "expired",
      displayName: "sample",
      resourceOrigin: "https://resource.example.invalid",
    }),
  );
  expect(result.status).toBe(403);
  const html = await result.text();
  expect(html).toContain('data-page="user-login-expired"');
  expect(html).not.toContain("data-request-id");
});
it("rejects duplicate/unknown/malformed query, mismatched origin and wrong methods before preparation", async () => {
  const never: PrepareGeneralLogin = {
    execute: () => {
      throw new Error("must not prepare");
    },
  };
  for (const path of [
    "/login",
    "/login?request=x&request=y",
    "/login?request=x&reason=expired",
    "/login?request=%FF",
  ]) {
    expect((await getGeneralLogin(request(path), origin, never)).status).toBe(
      400,
    );
  }
  expect(
    (await getGeneralLogin(request(), "https://other.example.invalid", never))
      .status,
  ).toBe(400);
  expect(
    (await getGeneralLogin(request(undefined, "POST"), origin, never)).status,
  ).toBe(405);
});
it("maps a matched expired form proof to the distinct API error without a session cookie", async () => {
  const response = await postGeneralLogin(
    new Request(origin + "/api/user/login", {
      method: "POST",
      headers: {
        Origin: origin,
        Cookie: "__Host-bansho_user_prelogin=fictional",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        userId: "fixture-user",
        password: "fictional-password",
        requestId: "fictional",
        csrfToken: "fictional",
      }),
    }),
    origin,
    { execute: () => Promise.resolve({ kind: "expired-request" }) },
  );
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({
    error: { code: "LOGIN_REQUEST_EXPIRED" },
  });
  expect(response.headers.has("Set-Cookie")).toBe(false);
});
