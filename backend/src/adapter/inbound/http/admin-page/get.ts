import { htmlEntry } from "../html-entry";
import type { CheckAdminSession } from "../../../../application/ports/inbound/check-admin-session";
import { readCookie } from "../cookies";

export async function getAdminPage(
  request: Request,
  origin: string,
  check: CheckAdminSession,
): Promise<Response> {
  if (new URL(request.url).origin !== origin) {
    return new Response("Forbidden", { status: 403 });
  }
  const result = await check.execute({
    token: readCookie(
      request.headers.get("Cookie"),
      "__Host-bansho_admin_session",
    ),
  });
  switch (result.kind) {
    case "authenticated":
      return htmlEntry({ page: "admin" });
    case "not-authenticated":
      return new Response(null, {
        status: 302,
        headers: { Location: "/admin/login" },
      });
    case "expired":
      return new Response(null, {
        status: 302,
        headers: { Location: "/admin/login?reason=expired" },
      });
    case "unavailable":
      return htmlEntry({ page: "unavailable" }, 503);
  }
}
