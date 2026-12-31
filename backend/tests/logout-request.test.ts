import { expect, it } from "vitest";
import { readLogoutRequest } from "../src/adapter/inbound/http/oidc/logout-request";
const origin = "https://op.example.invalid";
it.each(["GET", "POST"])(
  "accepts standard %s without executing logout or trusting browser cookies",
  async (method) => {
    const query =
      "client_id=fixture-client&post_logout_redirect_uri=https%3A%2F%2Fapp.example.invalid%2Fbansho%2Flogout%2Fcallback&state=a%20b&extension=ignored";
    const request = new Request(
      origin + "/oidc/logout" + (method === "GET" ? "?" + query : ""),
      {
        method,
        ...(method === "POST"
          ? {
              headers: { "Content-Type": "application/x-www-form-urlencoded" },
              body: query,
            }
          : {}),
      },
    );
    expect(await readLogoutRequest(request)).toEqual({
      kind: "parsed",
      parameters: {
        clientId: "fixture-client",
        redirectUri: "https://app.example.invalid/bansho/logout/callback",
        state: "a b",
        hint: undefined,
      },
    });
  },
);
it.each([
  "state=one&st%61te=two",
  "id_token_hint=one&id_token_hint=two",
  "state=%FF",
  "extension=%ZZ",
])(
  "rejects ambiguous parameters or invalid UTF-8/encoding %s",
  async (query) => {
    const result = await readLogoutRequest(
      new Request(origin + "/oidc/logout?" + query),
    );
    expect(result.kind).toBe("rejected");
    if (result.kind === "rejected") {
      expect(result.response.status).toBe(400);
      expect(result.response.headers.get("Location")).toBeNull();
    }
  },
);
it.each(["GET", "POST"])("enforces the 16 KiB limit for %s", async (method) => {
  const text = "id_token_hint=" + "a".repeat(16384),
    result = await readLogoutRequest(
      new Request(
        origin + "/oidc/logout" + (method === "GET" ? "?" + text : ""),
        {
          method,
          ...(method === "POST"
            ? {
                headers: {
                  "Content-Type": "application/x-www-form-urlencoded",
                },
                body: text,
              }
            : {}),
        },
      ),
    );
  expect(result.kind).toBe("rejected");
  if (result.kind === "rejected") {
    expect(result.response.status).toBe(413);
  }
});
it("rejects unsupported methods and a JSON standard request", async () => {
  for (const request of [
    new Request(origin + "/oidc/logout", { method: "DELETE" }),
    new Request(origin + "/oidc/logout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    }),
  ]) {
    const result = await readLogoutRequest(request);
    expect(result.kind).toBe("rejected");
    if (result.kind === "rejected") {
      expect(result.response.status).toBe(
        request.method === "DELETE" ? 405 : 415,
      );
    }
  }
});
it("does not merge POST query with form data", async () => {
  const result = await readLogoutRequest(
    new Request(origin + "/oidc/logout?state=a", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "state=b",
    }),
  );
  expect(result.kind).toBe("rejected");
});
