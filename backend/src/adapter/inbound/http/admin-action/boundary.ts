import { hasDuplicateAuthCookie, readCookie } from "../cookies";
export function validAdminSource(
  request: Request,
  origin: string,
  update: boolean,
): boolean {
  const site = request.headers.get("Sec-Fetch-Site");
  if (
    new URL(request.url).origin !== origin ||
    (site !== null && site !== "same-origin") ||
    hasDuplicateAuthCookie(request.headers.get("Cookie"))
  ) {
    return false;
  }
  if (!update) {
    return true;
  }
  const source = request.headers.get("Origin");
  if (source === null) {
    return false;
  }
  try {
    const url = new URL(source);
    return (
      url.protocol === "https:" &&
      url.origin === origin &&
      url.username === "" &&
      url.password === "" &&
      url.pathname === "/" &&
      url.search === "" &&
      url.hash === ""
    );
  } catch {
    return false;
  }
}
export function adminSessionToken(request: Request): string | undefined {
  return readCookie(
    request.headers.get("Cookie"),
    "__Host-bansho_admin_session",
  );
}
export function adminAccessFailure(
  kind: "not-authenticated" | "expired" | "invalid-request" | "unavailable",
): Response {
  switch (kind) {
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
    case "invalid-request":
      return Response.json(
        { error: { code: "INVALID_REQUEST" } },
        { status: 403 },
      );
    case "unavailable":
      return Response.json(
        { error: { code: "AUTH_UNAVAILABLE" } },
        { status: 503 },
      );
  }
}
