import { readCookie } from "../cookies";
export function generalLogoutCookie(id: string): string {
  return "__Host-bansho_user_logout_" + id;
}
export function singleLogoutCookies(request: Request): boolean {
  const names = new Set<string>();
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const name = part.trim().split("=", 1)[0] ?? "";
    if (
      name === "__Host-bansho_user_session" ||
      name.startsWith("__Host-bansho_user_logout_")
    ) {
      if (names.has(name)) {
        return false;
      }
      names.add(name);
    }
  }
  return (
    [...names].filter((v) => v.startsWith("__Host-bansho_user_logout_"))
      .length <= 8
  );
}
export function browserLogoutSource(request: Request, origin: string): boolean {
  const site = request.headers.get("Sec-Fetch-Site");
  return (
    new URL(request.url).origin === origin &&
    request.headers.get("Origin") === origin &&
    (site === null || site === "same-origin") &&
    singleLogoutCookies(request)
  );
}
export function readGeneralLogoutProof(
  request: Request,
  id: string,
): string | undefined {
  return readCookie(request.headers.get("Cookie"), generalLogoutCookie(id));
}
