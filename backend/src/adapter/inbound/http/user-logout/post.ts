import { z } from "zod";
import type { EndGeneralLogout } from "../../../../application/ports/inbound/end-general-logout";
import { readCookie } from "../cookies";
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
/** 同一Originと一般専用のCookie・CSRFを検証し、対象の保存確定後だけそのCookieを削除する。 */
export async function postGeneralLogout(
  request: Request,
  origin: string,
  end: EndGeneralLogout,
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
  const result = await end.execute({
    requestOrigin: origin,
    operationId: v.operationId,
    csrfToken: v.csrfToken,
    browserProof: proof,
    sessionToken: readCookie(
      request.headers.get("Cookie"),
      "__Host-bansho_user_session",
    ),
    state: v.state,
  });
  if (result.kind !== "ended") {
    return logoutFailure(result.kind);
  }
  return Response.json(
    { status: "ended", next: result.next },
    {
      headers: {
        ...LOGOUT_HEADERS,
        ...(result.clearSessionCookie
          ? {
              "Set-Cookie":
                "__Host-bansho_user_session=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0",
            }
          : {}),
      },
    },
  );
}
