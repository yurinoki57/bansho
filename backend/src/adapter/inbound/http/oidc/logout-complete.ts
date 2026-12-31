import { z } from "zod";
import type { CompleteRpLogout } from "../../../../application/ports/inbound/complete-rp-logout";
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
  })
  .strict();
/** 第1者RPのclient認証と厳密な本文を検証し、操作単位のPortへ接続する。ブラウザーCookieを認証に流用しない。 */
export async function completeRpLogout(
  request: Request,
  operation: CompleteRpLogout,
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
    requestOrigin: new URL(request.url).origin,
    clientId: client.clientId,
    clientSecret: client.secret,
  });
  if (result.kind === "complete") {
    return Response.json({ kind: "complete" }, { headers: LOGOUT_HEADERS });
  }
  return logoutFailure(result.kind);
}
