import { z } from "zod";
import type { CancelGeneralLogout } from "../../../../application/ports/inbound/cancel-general-logout";
import { browserLogoutSource, readGeneralLogoutProof } from "./boundary";
import {
  readLogoutJson,
  logoutFailure,
  LOGOUT_HEADERS,
} from "../../../shared/logout-http";
const input = z
  .object({ operationId: z.uuid(), csrfToken: z.string() })
  .strict();
/** 一般ログアウト確認を取り消し、親セッションと認証Cookieを変更しない。 */
export async function cancelGeneralLogout(
  request: Request,
  origin: string,
  cancel: CancelGeneralLogout,
): Promise<Response> {
  if (request.method !== "POST") {
    return Response.json(
      { error: { code: "METHOD_NOT_ALLOWED" } },
      { status: 405, headers: { ...LOGOUT_HEADERS, Allow: "POST" } },
    );
  }
  if (!browserLogoutSource(request, origin)) {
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
    return logoutFailure("invalid-request");
  }
  const v = parsed.data,
    proof = readGeneralLogoutProof(request, v.operationId);
  if (!proof) {
    return logoutFailure("invalid-request");
  }
  const result = await cancel.execute({
    requestOrigin: origin,
    operationId: v.operationId,
    csrfToken: v.csrfToken,
    browserProof: proof,
  });
  return result.kind === "cancelled"
    ? Response.json({ status: "cancelled" }, { headers: LOGOUT_HEADERS })
    : logoutFailure(result.kind);
}
