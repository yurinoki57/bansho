import type { PrepareGeneralLogin } from "../../../../application/ports/inbound/prepare-general-login";
import { parseOidcForm } from "../../../shared/oidc-form";
import { readAuthorizationCookies } from "../oidc/authorization-cookies";
import { htmlEntry } from "../html-entry";
export async function getGeneralLogin(
  request: Request,
  origin: string,
  prepare: PrepareGeneralLogin,
): Promise<Response> {
  const failure = (
    status: number,
    page: "user-login-invalid" | "user-login-unavailable",
  ): Response => htmlEntry({ page }, status);
  if (request.method !== "GET") {
    const response = failure(405, "user-login-invalid");
    response.headers.set("Allow", "GET");
    return response;
  }
  const url = new URL(request.url),
    entries = parseOidcForm(url.search.slice(1)),
    cookies = readAuthorizationCookies(request.headers.get("Cookie"));
  if (
    url.origin !== origin ||
    !entries ||
    entries.length !== 1 ||
    entries[0]?.[0] !== "request" ||
    !cookies
  ) {
    return failure(400, "user-login-invalid");
  }
  const id = entries[0][1];
  const result = await prepare.execute({
    requestOrigin: url.origin,
    authorizationRequestId: id,
    browserToken: cookies.browserToken,
  });
  switch (result.kind) {
    case "invalid":
      return failure(400, "user-login-invalid");
    case "unavailable":
      return failure(503, "user-login-unavailable");
    case "expired":
      return htmlEntry(
        {
          page: "user-login-expired",
          displayName: result.displayName,
          resourceOrigin: result.resourceOrigin,
        },
        403,
      );
    case "prepared":
      return htmlEntry({
        page: "user-login",
        displayName: result.displayName,
        resourceOrigin: result.resourceOrigin,
        requestId: result.requestId,
        csrfToken: result.csrfToken,
        authorizationRequestId: id,
        reason: result.expiredSession ? "expired" : "",
      });
  }
}
