import { actionProof } from "./boundary";
import type { OpenAccount } from "../../../../application/ports/inbound/open-account";
import { readAuthorizationCookies } from "../oidc/authorization-cookies";
import { htmlEntry } from "../html-entry";
export async function getAccount(
  request: Request,
  origin: string,
  open: OpenAccount,
): Promise<Response> {
  const url = new URL(request.url);
  const cookies = readAuthorizationCookies(request.headers.get("Cookie"));
  if (request.method !== "GET") {
    return new Response(null, { status: 405, headers: { Allow: "GET" } });
  }
  if (!cookies || url.origin !== origin || url.search) {
    return htmlEntry({ page: "unavailable" }, 400);
  }
  const view = await open.execute(cookies.sessionToken);
  switch (view.kind) {
    case "unavailable":
      return htmlEntry({ page: "unavailable" }, 503);
    case "account": {
      if (!cookies.sessionToken) {
        return htmlEntry({ page: "unavailable" }, 503);
      }
      const operationId = crypto.randomUUID();
      return htmlEntry({
        page: "account",
        operationId,
        logoutToken: actionProof(
          cookies.sessionToken,
          "/account/logout/" + operationId,
          0,
        ),
        emailStatus: view.emailRequest
          ? "pending"
          : view.email
            ? "verified"
            : "empty",
        email: url.pathname === "/account/email" ? view.email : "",
        emailRequest:
          url.pathname === "/account/email" ? view.emailRequest : "",
        section:
          url.pathname === "/account/email"
            ? "email"
            : url.pathname === "/account/security"
              ? "security"
              : url.pathname === "/account/security/password"
                ? "password"
                : url.pathname === "/account/profile"
                  ? "profile"
                  : "home",
        version: String(view.version),
        csrfToken: actionProof(
          cookies.sessionToken,
          url.pathname,
          view.version,
        ),
        userId: view.userId,
        displayName: view.displayName,
      });
    }
    case "login": {
      const response = htmlEntry({
        page: "account-login",
        requestId: view.requestId,
        csrfToken: view.csrfToken,
        reason: view.expired ? "expired" : "",
      });
      response.headers.append(
        "Set-Cookie",
        `__Host-bansho_account_login=${view.browserToken}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=600`,
      );
      return response;
    }
  }
}
