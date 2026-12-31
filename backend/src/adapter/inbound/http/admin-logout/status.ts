import { z } from "zod";
import type { CheckAdminLogout } from "../../../../application/ports/inbound/check-admin-logout";

import {
  adminLogoutSource,
  adminLogoutProof,
  adminLogoutFailure,
} from "./boundary";
import { readLogoutJson, LOGOUT_HEADERS } from "../../../shared/logout-http";
const input = z
  .object({ operationId: z.uuid(), csrfToken: z.string() })
  .strict();
/** 管理専用Cookie・同一Origin・CSRFを検証し、操作結果をHTTPへ明示変換する。一般状態は受け付けない。 */
export async function checkAdminLogout(
  request: Request,
  origin: string,
  operation: CheckAdminLogout,
): Promise<Response> {
  if (request.method !== "POST") {
    return Response.json(
      { error: { code: "METHOD_NOT_ALLOWED" } },
      { status: 405, headers: { ...LOGOUT_HEADERS, Allow: "POST" } },
    );
  }
  if (!adminLogoutSource(request, origin, true)) {
    return Response.json(
      { error: { code: "INVALID_REQUEST" } },
      { status: 403, headers: LOGOUT_HEADERS },
    );
  }
  const body = await readLogoutJson(request);
  if (body.kind === "response") {
    return body.response;
  }
  const parsed = input.safeParse(body.value);
  if (!parsed.success) {
    return adminLogoutFailure("invalid-request");
  }
  const value = parsed.data,
    proof = adminLogoutProof(request, value.operationId);
  if (!proof) {
    return adminLogoutFailure("invalid-request");
  }
  const result = await operation.execute({
    operationId: value.operationId,
    browserProof: proof,
    csrfToken: value.csrfToken,
  });
  const response =
    result.kind === "observed"
      ? Response.json({ status: result.status }, { headers: LOGOUT_HEADERS })
      : adminLogoutFailure(result.kind);
  if (result.kind === "observed" && result.status === "ended") {
    response.headers.append(
      "Set-Cookie",
      "__Host-bansho_admin_logout_notice=1; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=600",
    );
  }
  return response;
}
