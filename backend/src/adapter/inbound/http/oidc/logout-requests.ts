import { z } from "zod";
import type { PrepareRpLogout } from "../../../../application/ports/inbound/prepare-rp-logout";
import { readOidcBasic } from "./client-basic";
import {
  readLogoutJson,
  logoutFailure,
  LOGOUT_HEADERS,
} from "../../../shared/logout-http";
const input = z.object({ accessToken: z.string() }).strict();
/** 第1者RPのclient認証と厳密な本文を検証し、操作単位のPortへ接続する。ブラウザーCookieを認証に流用しない。 */
export async function prepareRpLogout(
  request: Request,
  operation: PrepareRpLogout,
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
    accessToken: parsed.data.accessToken,
    requestOrigin: new URL(request.url).origin,
    clientId: client.clientId,
    clientSecret: client.secret,
  });
  if (result.kind === "prepared") {
    return Response.json(
      {
        kind: "prepared",
        operationId: result.operationId,
        state: result.state,
        browserProof: result.browserProof,
        next: result.next,
        expiresAt: result.expiresAt,
      },
      { headers: LOGOUT_HEADERS },
    );
  }
  return logoutFailure(result.kind);
}
