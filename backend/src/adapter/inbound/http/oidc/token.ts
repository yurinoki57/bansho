import type { ExchangeOidcCode } from "../../../../application/ports/inbound/exchange-oidc-code";
import { readOidcForm } from "../../../shared/oidc-form";
import { readOidcBasic } from "./client-basic";
function failure(
  error: string,
  status: number,
  extra: HeadersInit = {},
): Response {
  const headers = new Headers(extra);
  headers.set("Cache-Control", "no-store");
  headers.set("Pragma", "no-cache");
  headers.set("X-Content-Type-Options", "nosniff");
  return Response.json({ error }, { status, headers });
}
export async function exchangeOidcCode(
  request: Request,
  exchange: ExchangeOidcCode,
): Promise<Response> {
  if (request.method !== "POST") {
    return failure("invalid_request", 405, { Allow: "POST" });
  }
  if (new URL(request.url).search !== "") {
    return failure("invalid_request", 400);
  }
  const entries = await readOidcForm(request);
  if (!entries) {
    return failure("invalid_request", 400);
  }
  const known = new Set([
      "grant_type",
      "code",
      "redirect_uri",
      "code_verifier",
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
      return failure("invalid_request", 400);
    }
    fields.set(key, value);
  }
  if (
    [
      "client_id",
      "client_secret",
      "client_assertion",
      "client_assertion_type",
    ].some((key) => fields.has(key)) ||
    request.headers.get("Authorization")?.includes(",")
  ) {
    return failure("invalid_request", 400);
  }
  const client = readOidcBasic(request.headers.get("Authorization"));
  if (!client) {
    return failure("invalid_client", 401, {
      "WWW-Authenticate": 'Basic realm="Bansho"',
    });
  }
  const grantType = fields.get("grant_type");
  if (grantType === undefined || grantType === "") {
    return failure("invalid_request", 400);
  }
  const result = await exchange.execute({
    requestOrigin: new URL(request.url).origin,
    clientId: client.clientId,
    clientSecret: client.secret,
    grantType,
    code: fields.get("code"),
    redirectUri: fields.get("redirect_uri"),
    verifier: fields.get("code_verifier"),
  });
  if (result.kind === "error") {
    return failure(
      result.error,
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
  return Response.json(
    {
      access_token: result.accessToken,
      token_type: "Bearer",
      expires_in: result.expiresIn,
      id_token: result.idToken,
      scope: result.scope,
    },
    {
      headers: {
        "Cache-Control": "no-store",
        Pragma: "no-cache",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}
