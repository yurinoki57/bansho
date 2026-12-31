import { hasDuplicateAuthCookie, readCookie } from "../cookies";
import { LOGOUT_HEADERS, logoutFailure } from "../../../shared/logout-http";
export function adminLogoutCookie(id: string): string {
  return "__Host-bansho_admin_logout_" + id;
}
export function adminLogoutCookies(
  request: Request,
): readonly string[] | undefined {
  const names = new Set<string>();
  if (hasDuplicateAuthCookie(request.headers.get("Cookie"))) {
    return undefined;
  }
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const name = part.trim().split("=", 1)[0] ?? "";
    if (name.startsWith("__Host-bansho_admin_logout_")) {
      if (names.has(name)) {
        return undefined;
      }
      names.add(name);
    }
  }
  return names.size <= 8 ? [...names] : undefined;
}
export function adminLogoutSource(
  request: Request,
  origin: string,
  update: boolean,
): boolean {
  const site = request.headers.get("Sec-Fetch-Site");
  return (
    new URL(request.url).origin === origin &&
    (site === null || site === "same-origin" || (!update && site === "none")) &&
    (!update || request.headers.get("Origin") === origin) &&
    adminLogoutCookies(request) !== undefined
  );
}
export function adminLogoutProof(
  request: Request,
  id: string,
): string | undefined {
  return readCookie(request.headers.get("Cookie"), adminLogoutCookie(id));
}
export function adminLogoutFailure(kind: string): Response {
  if (kind === "not-authenticated" || kind === "expired") {
    return Response.json(
      {
        error: {
          code: kind === "expired" ? "SESSION_EXPIRED" : "NOT_AUTHENTICATED",
        },
      },
      { status: 401, headers: LOGOUT_HEADERS },
    );
  }
  return logoutFailure(kind);
}
