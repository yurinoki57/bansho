import type { ContinueOidc } from "../../../../application/ports/inbound/continue-oidc";
import { parseOidcForm } from "../../../shared/oidc-form";
import { readAuthorizationCookies } from "./authorization-cookies";
import {
  authorizationResponse,
  authorizationNotice,
  oidcLocalFailure,
} from "./authorization-response";
export async function continueOidc(
  request: Request,
  continuation: ContinueOidc,
): Promise<Response> {
  if (request.method !== "GET") {
    const response = oidcLocalFailure(400);
    return new Response(response.body, {
      status: 405,
      headers: { ...Object.fromEntries(response.headers), Allow: "GET" },
    });
  }
  const url = new URL(request.url),
    entries = parseOidcForm(url.search.slice(1)),
    cookies = readAuthorizationCookies(request.headers.get("Cookie"));
  if (
    !entries ||
    entries.length !== 1 ||
    entries[0]?.[0] !== "request" ||
    !cookies
  ) {
    return oidcLocalFailure(400);
  }
  const result = await continuation.execute({
    requestOrigin: url.origin,
    requestId: entries[0][1],
    browserToken: cookies.browserToken,
    sessionToken: cookies.sessionToken,
  });
  switch (result.kind) {
    case "response":
      return authorizationResponse({
        resourceName: result.resourceName,
        redirectUri: result.redirectUri,
        responseMode: result.responseMode,
        issuer: result.issuer,
        state: result.state,
        code: result.code,
        error: result.error,
      });
    case "invalid":
      return oidcLocalFailure(400);
    case "denied":
      return authorizationNotice(403);
    case "unavailable":
      return authorizationNotice(503);
  }
}
