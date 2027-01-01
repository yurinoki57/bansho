import { createHmac, timingSafeEqual } from "node:crypto";
import { readAuthorizationCookies } from "../oidc/authorization-cookies";
import { readJson } from "../read-json";
/** HttpOnlyの一般Cookieが交換されたら古い画面の送信も受け付けない。 */
export function actionProof(
  token: string,
  path: string,
  version: number,
): string {
  return createHmac("sha256", token)
    .update("bansho.account:" + path + ":" + String(version))
    .digest("base64url");
}
export function failure(status: number, code: string): Response {
  return Response.json({ error: { code } }, { status });
}
export async function accountBody(
  request: Request,
  origin: string,
): Promise<Response | { token: string; value: unknown }> {
  const url = new URL(request.url),
    site = request.headers.get("Sec-Fetch-Site");
  if (request.method !== "POST") {
    return failure(405, "METHOD_NOT_ALLOWED");
  }
  if (
    url.origin !== origin ||
    url.search ||
    request.headers.get("Origin") !== origin ||
    (site !== null && site !== "same-origin")
  ) {
    return failure(403, "INVALID_REQUEST");
  }
  const token = readAuthorizationCookies(
    request.headers.get("Cookie"),
  )?.sessionToken;
  if (!token) {
    return failure(401, "EXPIRED");
  }
  const result = await readJson(request, true);
  return result.kind === "failure"
    ? result.response
    : { token, value: result.value };
}
export function matchesProof(
  token: string,
  path: string,
  version: number,
  csrf: string,
): boolean {
  const supplied = Buffer.from(csrf);
  return (
    supplied.length === 43 &&
    timingSafeEqual(supplied, Buffer.from(actionProof(token, path, version)))
  );
}
