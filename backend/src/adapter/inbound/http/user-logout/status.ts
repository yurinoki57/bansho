import { z } from "zod";
import type { CheckGeneralLogout } from "../../../../application/ports/inbound/check-general-logout";
import { browserLogoutSource, readGeneralLogoutProof } from "./boundary";
import {
  readLogoutJson,
  logoutFailure,
  LOGOUT_HEADERS,
} from "../../../shared/logout-http";
const input = z
  .object({
    operationId: z.uuid(),
    csrfToken: z.string(),
    state: z.string().optional(),
  })
  .strict();
/** 終了した一般Cookieの代わりに操作Cookieを使い、同じ操作の結果だけを返す。 */
export async function checkGeneralLogout(
  request: Request,
  origin: string,
  check: CheckGeneralLogout,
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
  const result = await check.execute({
    requestOrigin: origin,
    operationId: v.operationId,
    csrfToken: v.csrfToken,
    browserProof: proof,
    state: v.state,
  });
  return result.kind === "observed"
    ? Response.json(
        { status: result.status, next: result.next },
        { headers: LOGOUT_HEADERS },
      )
    : logoutFailure(result.kind);
}
