import type { IntrospectOidcToken } from "../../../../application/ports/inbound/introspect-oidc-token";
import { readOidcForm } from "../../../shared/oidc-form";
import { readOidcBasic } from "./client-basic";
function reply(
  value: Readonly<Record<string, unknown>>,
  status = 200,
  extra: HeadersInit = {},
): Response {
  const headers = new Headers(extra);
  headers.set("Cache-Control", "no-store");
  headers.set("Pragma", "no-cache");
  headers.set("X-Content-Type-Options", "nosniff");
  return Response.json(value, { status, headers });
}
export async function introspectOidcToken(
  request: Request,
  introspect: IntrospectOidcToken,
): Promise<Response> {
  if (request.method !== "POST") {
    return reply({ error: "invalid_request" }, 405, { Allow: "POST" });
  }
  if (new URL(request.url).search !== "") {
    return reply({ error: "invalid_request" }, 400);
  }
  const entries = await readOidcForm(request);
  if (!entries) {
    return reply({ error: "invalid_request" }, 400);
  }
  const known = new Set([
      "token",
      "token_type_hint",
      "bansho_activity",
      "client_id",
      "client_secret",
      "client_assertion",
      "client_assertion_type",
    ]),
    fields = new Map<string, string>();
  for (const [key, value] of entries) {
    if (!known.has(key)) {
      continue;
    }
    if (fields.has(key)) {
      return reply({ error: "invalid_request" }, 400);
    }
    fields.set(key, value);
  }
  const activity = fields.get("bansho_activity");
  if (
    (activity !== undefined && activity !== "passive") ||
    [
      "client_id",
      "client_secret",
      "client_assertion",
      "client_assertion_type",
    ].some((key) => fields.has(key)) ||
    request.headers.get("Authorization")?.includes(",")
  ) {
    return reply({ error: "invalid_request" }, 400);
  }
  const client = readOidcBasic(request.headers.get("Authorization"));
  if (!client) {
    return reply({ error: "invalid_client" }, 401, {
      "WWW-Authenticate": 'Basic realm="Bansho"',
    });
  }
  const result = await introspect.execute({
    requestOrigin: new URL(request.url).origin,
    clientId: client.clientId,
    clientSecret: client.secret,
    token: fields.get("token"),
    activity: activity ?? "interactive",
  });
  switch (result.kind) {
    case "inactive":
      return reply({ active: false });
    case "active":
      return reply({
        active: true,
        ...(result.activity === "passive"
          ? { bansho_activity: "passive" }
          : {}),
        client_id: result.clientId,
        sub: result.subject,
        aud: result.audience,
        scope: result.scope,
        exp: result.expiresAtSeconds,
        idle_expires_at: result.idleExpiresAtSeconds,
        iat: result.issuedAtSeconds,
        token_type: "Bearer",
      });
    case "error":
      return reply(
        { error: result.error },
        result.error === "invalid_client"
          ? 401
          : result.error === "temporarily_unavailable"
            ? 503
            : 400,
        result.error === "invalid_client"
          ? { "WWW-Authenticate": 'Basic realm="Bansho"' }
          : {},
      );
  }
}
