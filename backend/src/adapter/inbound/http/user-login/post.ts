import { z } from "zod";
import { readCookie } from "../cookies";
import { parseStrictJson } from "../../../shared/strict-json";
import { OidcIssuer } from "../../../../domain/oidc-registration";
import {
  isValidPassword,
  normaliseUserId,
} from "../../../../domain/credentials";
import type { LoginGeneralUser } from "../../../../application/ports/inbound/login-general-user";
const inputSchema = z
  .object({
    userId: z.string(),
    password: z.string(),
    requestId: z.string(),
    csrfToken: z.string(),
  })
  .strict();
function failure(
  status: number,
  code: string,
  extra: HeadersInit = {},
): Response {
  const headers = new Headers(extra);
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  return Response.json({ error: { code } }, { status, headers });
}
/** 一般ログインだけのCookie/Origin/CSRFと入力を検証し、コード発行を行わず固定continue経路を返す。 */
export async function postGeneralLogin(
  request: Request,
  origin: string,
  login: LoginGeneralUser,
  purpose: "account" | "oidc" = "oidc",
): Promise<Response> {
  if (!OidcIssuer.create(origin)) {
    return failure(503, "AUTH_UNAVAILABLE");
  }
  if (request.method !== "POST") {
    return failure(405, "METHOD_NOT_ALLOWED", { Allow: "POST" });
  }
  const site = request.headers.get("Sec-Fetch-Site"),
    cookie = request.headers.get("Cookie");
  if (
    new URL(request.url).origin !== origin ||
    request.headers.get("Origin") !== origin ||
    (site !== null && site !== "same-origin")
  ) {
    return failure(403, "INVALID_REQUEST");
  }
  const browserCookie =
    purpose === "account"
      ? "__Host-bansho_account_login"
      : "__Host-bansho_user_prelogin";
  for (const name of [browserCookie, "__Host-bansho_user_session"]) {
    if (
      (cookie ?? "")
        .split(";")
        .filter((part) => part.trim().split("=", 1)[0] === name).length > 1
    ) {
      return failure(403, "INVALID_REQUEST");
    }
  }
  const browserToken = readCookie(cookie, browserCookie);
  if (!browserToken) {
    return failure(403, "INVALID_REQUEST");
  }
  const type = request.headers.get("Content-Type");
  if (!type || !/^application\/json(?:\s*;\s*charset=utf-8)?$/iu.test(type)) {
    return failure(415, "UNSUPPORTED_MEDIA_TYPE");
  }
  const reader = request.body?.getReader();
  if (!reader) {
    return failure(400, "INVALID_INPUT");
  }
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let size = 0,
    text = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      const bytes: unknown = chunk.value;
      if (!(bytes instanceof Uint8Array)) {
        return failure(400, "INVALID_INPUT");
      }
      size += bytes.byteLength;
      if (size > 16384) {
        await reader.cancel();
        return failure(413, "BODY_TOO_LARGE");
      }
      text += decoder.decode(bytes, { stream: true });
    }
    text += decoder.decode();
  } catch {
    return failure(400, "INVALID_INPUT");
  } finally {
    reader.releaseLock();
  }
  let value: unknown;
  try {
    value = parseStrictJson(text, 16384);
  } catch {
    return failure(400, "INVALID_INPUT");
  }
  const parsed = inputSchema.safeParse(value);
  if (!parsed.success) {
    return failure(400, "INVALID_INPUT");
  }
  const input = parsed.data,
    fields: {
      userId?: "required" | "format";
      password?: "required" | "format";
    } = {};
  if (normaliseUserId(input.userId) === undefined) {
    fields.userId = input.userId.length === 0 ? "required" : "format";
  }
  if (!isValidPassword(input.password)) {
    fields.password = input.password.length === 0 ? "required" : "format";
  }
  if (fields.userId || fields.password) {
    return Response.json(
      { error: { code: "INVALID_INPUT", fields } },
      {
        status: 400,
        headers: {
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      },
    );
  }
  const result = await login.execute({
    purpose,
    userId: input.userId,
    password: input.password,
    requestId: input.requestId,
    csrfToken: input.csrfToken,
    browserToken,
    previousSessionToken: readCookie(cookie, "__Host-bansho_user_session"),
  });
  switch (result.kind) {
    case "authenticated":
      return Response.json(
        {
          next:
            purpose === "account"
              ? "/account"
              : "/oidc/continue?request=" +
                encodeURIComponent(result.authorizationRequestId),
        },
        {
          headers: {
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Set-Cookie": `__Host-bansho_user_session=${result.sessionToken}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000`,
          },
        },
      );
    case "invalid-input":
      return failure(400, "INVALID_INPUT");
    case "expired-request":
      return failure(403, "LOGIN_REQUEST_EXPIRED");
    case "invalid-request":
      return failure(403, "INVALID_REQUEST");
    case "invalid-credentials":
      return failure(401, "INVALID_CREDENTIALS");
    case "limited":
      return failure(429, "LOGIN_LIMITED", {
        "Retry-After": String(result.retryAfter),
      });
    case "unavailable":
      return failure(503, "AUTH_UNAVAILABLE");
  }
}
