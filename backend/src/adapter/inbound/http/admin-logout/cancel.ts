import { z } from "zod";
import type { CancelAdminLogout } from "../../../../application/ports/inbound/cancel-admin-logout";

import {
  adminLogoutSource,
  adminLogoutProof,
  adminLogoutFailure,
  adminLogoutCookie,
} from "./boundary";
import { readLogoutJson, LOGOUT_HEADERS } from "../../../shared/logout-http";
const input = z
  .object({ operationId: z.uuid(), csrfToken: z.string() })
  .strict();
/** 管理専用Cookie・同一Origin・CSRFを検証し、操作結果をHTTPへ明示変換する。一般状態は受け付けない。 */
export async function cancelAdminLogout(
  request: Request,
  origin: string,
  operation: CancelAdminLogout,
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
  return result.kind === "cancelled"
    ? Response.json(
        { status: "cancelled" },
        {
          headers: {
            ...LOGOUT_HEADERS,
            "Set-Cookie": `${adminLogoutCookie(value.operationId)}=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`,
          },
        },
      )
    : adminLogoutFailure(result.kind);
}
