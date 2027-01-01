import type { AuthorizeOidc } from "../../../../application/ports/inbound/authorize-oidc";
import { readOidcForm } from "../../../shared/oidc-form";
import { readAuthorizationCookies } from "./authorization-cookies";
import {
  authorizationResponse,
  authorizationNotice,
  oidcLocalFailure,
} from "./authorization-response";
export async function authorizeOidc(
  request: Request,
  authorize: AuthorizeOidc,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "POST") {
    const response = oidcLocalFailure(400);
    return new Response(response.body, {
      status: 405,
      headers: { ...Object.fromEntries(response.headers), Allow: "GET, POST" },
    });
  }
  const entries = await readOidcForm(request),
    cookies = readAuthorizationCookies(request.headers.get("Cookie"));
  if (!entries || !cookies) {
    return oidcLocalFailure(400);
  }
  const result = await authorize.execute({
    requestOrigin: new URL(request.url).origin,
    entries,
    browserToken: cookies.browserToken,
    sessionToken: cookies.sessionToken,
  });
  switch (result.kind) {
    case "response": {
      const response = authorizationResponse({
        resourceName: result.resourceName,
        redirectUri: result.redirectUri,
        responseMode: result.responseMode,
        issuer: result.issuer,
        state: result.state,
        code: result.code,
        error: result.error,
      });
      // 伝送用Cookieの保存期限だけを更新し、番所での利用時刻は動かさない。
      if (result.code && cookies.sessionToken) {
        response.headers.append(
          "Set-Cookie",
          `__Host-bansho_user_session=${cookies.sessionToken}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000`,
        );
      }
      return response;
    }
    case "login":
      return new Response(null, {
        status: 302,
        headers: {
          Location: "/login?request=" + encodeURIComponent(result.requestId),
          "Set-Cookie": `__Host-bansho_user_prelogin=${result.browserToken}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=600`,
          "Cache-Control": "no-store",
          Pragma: "no-cache",
          "Referrer-Policy": "no-referrer",
          "X-Content-Type-Options": "nosniff",
        },
      });
    case "invalid":
      return oidcLocalFailure(400);
    case "denied":
      return authorizationNotice(403);
    case "unavailable":
      if (
        entries.some(([key, value]) => key === "prompt" && value === "none")
      ) {
        return oidcLocalFailure(503);
      }
      return authorizationNotice(503);
  }
}
