import type { PrepareAdminLogout } from "../../../../application/ports/inbound/prepare-admin-logout";
import { readCookie } from "../cookies";
import {
  adminLogoutCookie,
  adminLogoutCookies,
  adminLogoutSource,
  adminLogoutFailure,
} from "./boundary";
import { LOGOUT_HEADERS } from "../../../shared/logout-http";
/** 管理用の確認操作だけを準備し、専用の結果照会Cookieを発行する。画面の表示は専用のPage Adapterへ分け、このJSON境界から操作証明を本文へ渡さない。 */
export async function getAdminLogout(
  request: Request,
  origin: string,
  prepare: PrepareAdminLogout,
): Promise<Response> {
  if (request.method !== "GET") {
    return Response.json(
      { error: { code: "METHOD_NOT_ALLOWED" } },
      { status: 405, headers: { ...LOGOUT_HEADERS, Allow: "GET" } },
    );
  }
  if (!adminLogoutSource(request, origin, false)) {
    return Response.json(
      { error: { code: "INVALID_REQUEST" } },
      { status: 403, headers: LOGOUT_HEADERS },
    );
  }
  if (
    new URL(request.url).search !== "" ||
    (adminLogoutCookies(request)?.length ?? 8) >= 8
  ) {
    return adminLogoutFailure("invalid-request");
  }
  const result = await prepare.execute({
    sessionToken: readCookie(
      request.headers.get("Cookie"),
      "__Host-bansho_admin_session",
    ),
  });
  if (result.kind !== "prepared") {
    return adminLogoutFailure(result.kind);
  }
  return Response.json(
    {
      operationId: result.operationId,
      csrfToken: result.csrfToken,
      expiresAt: result.expiresAt,
      userId: result.userId,
    },
    {
      headers: {
        ...LOGOUT_HEADERS,
        "Set-Cookie": `${adminLogoutCookie(result.operationId)}=${result.browserProof}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400`,
      },
    },
  );
}
