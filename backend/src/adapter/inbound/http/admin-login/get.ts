import type { PrepareAdminLogin } from "../../../../application/ports/inbound/prepare-admin-login";
import { readCookie, hasDuplicateAuthCookie } from "../cookies";
import { htmlEntry } from "../html-entry";

export async function getAdminLogin(
  request: Request,
  origin: string,
  prepare: PrepareAdminLogin,
): Promise<Response> {
  const url = new URL(request.url);
  if (
    url.origin !== origin ||
    hasDuplicateAuthCookie(request.headers.get("Cookie"))
  ) {
    return new Response("Forbidden", { status: 403 });
  }
  const reasons = url.searchParams.getAll("reason");
  const result = await prepare.execute({
    sessionToken: readCookie(
      request.headers.get("Cookie"),
      "__Host-bansho_admin_session",
    ),
    browserToken: readCookie(
      request.headers.get("Cookie"),
      "__Host-bansho_admin_login",
    ),
    expiredReason: reasons.length === 1 && reasons[0] === "expired",
  });
  const loggedOut =
    readCookie(
      request.headers.get("Cookie"),
      "__Host-bansho_admin_logout_notice",
    ) === "1";
  switch (result.kind) {
    case "redirect":
      return new Response(null, {
        status: 302,
        headers: {
          Location: "/admin",
          ...(loggedOut
            ? {
                "Set-Cookie":
                  "__Host-bansho_admin_logout_notice=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0",
              }
            : {}),
        },
      });
    case "unavailable":
      return htmlEntry({ page: "unavailable" }, 503);
    case "ready": {
      const response = htmlEntry({
        page: "login",
        requestId: result.requestId,
        csrfToken: result.csrfToken,
        reason: result.expired ? "expired" : loggedOut ? "logged-out" : "",
      });
      response.headers.set(
        "Set-Cookie",
        `__Host-bansho_admin_login=${result.browserToken}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=600`,
      );
      if (loggedOut) {
        response.headers.append(
          "Set-Cookie",
          "__Host-bansho_admin_logout_notice=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0",
        );
      }
      return response;
    }
  }
}
