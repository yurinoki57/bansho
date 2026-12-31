import { z } from "zod";
import type { StageStandardLogout } from "../../../../application/ports/inbound/stage-standard-logout";
import type { ConsumeStandardLogout } from "../../../../application/ports/inbound/consume-standard-logout";
import type { PrepareGeneralLogoutPage } from "../../../../application/ports/inbound/prepare-general-logout-page";
import { readLogoutRequest } from "../oidc/logout-request";
import { readCookie } from "../cookies";
import { generalLogoutCookie, singleLogoutCookies } from "./boundary";
import { htmlEntry } from "../html-entry";
import { LOGOUT_HEADERS } from "../../../shared/logout-http";
const stageName = (id: string): string => "__Host-bansho_logout_request_" + id;
const stageCookie = (id: string, value: string): string =>
  stageName(id) +
  "=" +
  value +
  "; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=" +
  (value ? "600" : "0");
const failure = (
  reason: "absent" | "expired" | "invalid" | "changed" | "unavailable",
  status: number,
): Response => htmlEntry({ page: "general-logout-error", reason }, status);
/** 標準要求では終了せず、秘密を含まない303と独立Cookieで確認GETへ移す。SameSite=Lax Cookieが届かないPOSTを未認証と決めつけない。 */
export async function stageGeneralLogoutPage(
  request: Request,
  origin: string,
  stage: StageStandardLogout,
): Promise<Response> {
  if (new URL(request.url).origin !== origin) {
    return failure("invalid", 400);
  }
  const parsed = await readLogoutRequest(request);
  if (parsed.kind !== "parsed") {
    const response = failure("invalid", parsed.response.status),
      allow = parsed.response.headers.get("Allow");
    if (allow) {
      response.headers.set("Allow", allow);
    }
    return response;
  }
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed.parameters)) {
    if (value !== undefined) {
      values[key] = value;
    }
  }
  const r = await stage.execute({ requestOrigin: origin, parameters: values });
  if (r.kind === "invalid") {
    return failure("invalid", 400);
  }
  if (r.kind !== "staged") {
    return failure("unavailable", 503);
  }
  return new Response(null, {
    status: 303,
    headers: {
      ...LOGOUT_HEADERS,
      Location: "/oidc/logout/confirm?request=" + r.id,
      "Set-Cookie": stageCookie(r.id, r.proof),
    },
  });
}
/** 証明付き標準要求を一度だけ復元し、このGETで届いた現在の一般Cookieと対象を照合する。HttpOnly証明はHTMLへ渡さない。 */
export async function confirmGeneralLogoutPage(
  request: Request,
  origin: string,
  consume: ConsumeStandardLogout,
  prepare: PrepareGeneralLogoutPage,
): Promise<Response> {
  const url = new URL(request.url),
    entries = [...url.searchParams];
  if (request.method !== "GET") {
    const r = failure("invalid", 405);
    r.headers.set("Allow", "GET");
    return r;
  }
  if (
    url.origin !== origin ||
    entries.length !== 1 ||
    entries[0]?.[0] !== "request" ||
    !z.uuid().safeParse(entries[0][1]).success ||
    !singleLogoutCookies(request)
  ) {
    return failure("invalid", 400);
  }
  const id = entries[0][1],
    cookie = request.headers.get("Cookie"),
    proof = readCookie(cookie, stageName(id)),
    names = new Set<string>();
  for (const part of (cookie ?? "").split(";")) {
    const name = part.trim().split("=", 1)[0] ?? "";
    if (name.startsWith("__Host-bansho_logout_request_")) {
      if (names.has(name)) {
        return failure("invalid", 400);
      }
      names.add(name);
    }
  }
  if (!proof || names.size > 8) {
    const response = failure("invalid", 400);
    response.headers.append("Set-Cookie", stageCookie(id, ""));
    return response;
  }
  const consumed = await consume.execute({ requestOrigin: origin, id, proof });
  if (consumed.kind !== "consumed") {
    const r = failure(
      consumed.kind === "unavailable" ? "unavailable" : "expired",
      consumed.kind === "unavailable" ? 503 : 403,
    );
    r.headers.append("Set-Cookie", stageCookie(id, ""));
    return r;
  }
  const browserProofs: Record<string, string> = {};
  for (const part of (cookie ?? "").split(";")) {
    const pair = part.trim().split("=");
    if (pair[0]?.startsWith("__Host-bansho_user_logout_") && pair[1]) {
      browserProofs[pair[0].slice("__Host-bansho_user_logout_".length)] =
        pair[1];
    }
  }
  if (Object.keys(browserProofs).length >= 8) {
    const r = failure("invalid", 409);
    r.headers.append("Set-Cookie", stageCookie(id, ""));
    return r;
  }
  const p = consumed.parameters,
    r = await prepare.execute({
      requestOrigin: origin,
      sessionToken: readCookie(cookie, "__Host-bansho_user_session"),
      parameters: {
        clientId: p.clientId,
        redirectUri: p.redirectUri,
        state: p.state,
        hint: p.hint,
      },
      browserProofs,
    });
  if (r.kind !== "prepared") {
    const response = failure(
      r.kind === "not-authenticated"
        ? "absent"
        : r.kind === "target-changed"
          ? "changed"
          : r.kind === "expired-request"
            ? "expired"
            : r.kind === "unavailable"
              ? "unavailable"
              : "invalid",
      r.kind === "unavailable" ? 503 : r.kind === "target-changed" ? 409 : 400,
    );
    response.headers.append("Set-Cookie", stageCookie(id, ""));
    return response;
  }
  const response = htmlEntry({
    page: "general-logout",
    operationId: r.operationId,
    csrfToken: r.csrfToken,
    state: r.state ?? "",
    userId: r.userId,
    displayName: r.displayName,
    resourceOrigin: r.resourceOrigin,
    rpBound: r.rpBound ? "true" : "false",
    alreadyEnded: r.alreadyEnded ? "true" : "false",
  });
  response.headers.append("Set-Cookie", stageCookie(id, ""));
  response.headers.append(
    "Set-Cookie",
    generalLogoutCookie(r.operationId) +
      "=" +
      r.browserProof +
      "; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400",
  );
  if (r.clearSessionCookie) {
    response.headers.append(
      "Set-Cookie",
      "__Host-bansho_user_session=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0",
    );
  }
  return response;
}
