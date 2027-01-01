import { describe, expect, it } from "vitest";
import { authorizationResponse } from "../src/adapter/inbound/http/oidc/authorization-response";
const response = (state = "<&\"é+ b'><script>bad()</script>"): Response =>
  authorizationResponse({
    responseMode: "form_post",
    redirectUri: "https://resource.example.invalid/oauth2/callback",
    resourceName: '<対象 & "app">',
    issuer: "https://op.example.invalid",
    state,
    code: crypto.randomUUID(),
    error: undefined,
  });
describe("standard form_post HTML", () => {
  it("uses only a registered callback and hidden escaped standard fields", async () => {
    const result = response();
    const html = await result.text();
    expect(result.status).toBe(200);
    expect(result.headers.has("Location")).toBe(false);
    expect(html).toContain(
      'method="post" action="https://resource.example.invalid/oauth2/callback"',
    );
    expect(html).toContain('enctype="application/x-www-form-urlencoded"');
    expect(html).toContain('name="iss" value="https://op.example.invalid"');
    expect(html).toContain(
      "&lt;対象 &amp; &quot;app&quot;&gt;へ移動しています",
    );
    expect(html).toContain("&lt;script&gt;bad()&lt;/script&gt;");
    expect(html).not.toContain("<script>bad()");
    expect(html).not.toContain('type="module"');
    expect(html).toContain('type="submit">続ける');
    expect(html).toContain(
      "HTMLFormElement.prototype.submit.call(document.forms[0])",
    );
  });
  it("isolates per-response nonces and disables embedding, caches and referrers", async () => {
    const first = response(),
      second = response();
    const policy = first.headers.get("Content-Security-Policy");
    expect(policy).not.toBe(second.headers.get("Content-Security-Policy"));
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain(
      "form-action https://resource.example.invalid/oauth2/callback",
    );
    expect(policy).toContain("frame-ancestors 'none'; base-uri 'none'");
    expect(policy).not.toContain("unsafe-inline");
    const nonce = policy?.match(/script-src 'nonce-([a-f0-9]+)'/u)?.[1];
    expect(nonce).toHaveLength(32);
    expect(await first.text()).toContain(`<script nonce="${nonce ?? ""}">`);
    expect(first.headers.get("Cache-Control")).toBe("no-store");
    expect(first.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(first.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });
  it("outputs protocol errors without code or omitted state and preserves query redirects", async () => {
    const error = authorizationResponse({
      responseMode: "form_post",
      redirectUri: "https://resource.example.invalid/oauth2/callback",
      resourceName: "sample",
      issuer: "https://op.example.invalid",
      state: undefined,
      code: undefined,
      error: "login_required",
    });
    const html = await error.text();
    expect(html).toContain('name="error" value="login_required"');
    expect(html).not.toContain('name="state"');
    expect(html).not.toContain('name="code"');
    const query = authorizationResponse({
      responseMode: "query",
      redirectUri: "https://resource.example.invalid/oauth2/callback",
      resourceName: "sample",
      issuer: "https://op.example.invalid",
      state: "a&b",
      code: "test-only-code",
      error: undefined,
    });
    expect(query.status).toBe(302);
    expect(await query.text()).toBe("");
    expect(
      new URL(query.headers.get("Location") ?? "").searchParams.get("state"),
    ).toBe("a&b");
  });
});
