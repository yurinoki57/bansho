import type { CheckAdminSession } from "../../../../application/ports/inbound/check-admin-session";
import { readCookie } from "../cookies";

export async function getAdminSession(
  request: Request,
  origin: string,
  check: CheckAdminSession,
): Promise<Response> {
  if (new URL(request.url).origin !== origin) {
    return Response.json(
      { error: { code: "INVALID_REQUEST" } },
      { status: 403 },
    );
  }
  const result = await check.execute({
    token: readCookie(
      request.headers.get("Cookie"),
      "__Host-bansho_admin_session",
    ),
  });
  switch (result.kind) {
    case "authenticated":
      return Response.json({ authenticated: true, kind: "admin" });
    case "not-authenticated":
      return Response.json(
        { error: { code: "NOT_AUTHENTICATED" } },
        { status: 401 },
      );
    case "expired":
      return Response.json(
        { error: { code: "SESSION_EXPIRED" } },
        { status: 401 },
      );
    case "unavailable":
      return Response.json(
        { error: { code: "AUTH_UNAVAILABLE" } },
        { status: 503 },
      );
  }
}
