import { z } from "zod";
import type { CheckRpLogout } from "../../../../application/ports/inbound/check-rp-logout";
import { readOidcBasic } from "./client-basic";
import {
  readLogoutJson,
  logoutFailure,
  LOGOUT_HEADERS,
} from "../../../shared/logout-http";
const input = z
  .object({
    operationId: z.uuid(),
    browserProof: z.string(),
    state: z.string(),
    accessToken: z.string().optional(),
  })
  .strict();
/** 第1者RPのclient認証と厳密な本文を検証し、操作単位のPortへ接続する。ブラウザーCookieを認証に流用しない。 */
export async function checkRpLogout(
  request: Request,
  operation: CheckRpLogout,
): Promise<Response> {
  const body = await readLogoutJson(request);
  if (body.kind === "response") {
    return body.response;
  }
  const client = readOidcBasic(request.headers.get("Authorization"));
  if (!client) {
    return logoutFailure("invalid-client");
  }
  const parsed = input.safeParse(body.value);
  if (!parsed.success) {
    return logoutFailure("invalid-request");
  }
  const result = await operation.execute({
    operationId: parsed.data.operationId,
    browserProof: parsed.data.browserProof,
    state: parsed.data.state,
    accessToken: parsed.data.accessToken,
    requestOrigin: new URL(request.url).origin,
    clientId: client.clientId,
    clientSecret: client.secret,
  });
  if (result.kind === "observed") {
    return Response.json(
      {
        kind: "observed",
        status: result.status,
        targetMatches: result.targetMatches,
        expiresAt: result.expiresAt,
      },
      { headers: LOGOUT_HEADERS },
    );
  }
  return logoutFailure(result.kind);
}
