import { readCookie } from "../cookies";
import { z } from "zod";
import type { LoginAdmin } from "../../../../application/ports/inbound/login-admin";
import {
  isValidPassword,
  normaliseUserId,
} from "../../../../domain/credentials";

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
  headers: HeadersInit = {},
): Response {
  return Response.json({ error: { code } }, { status, headers });
}
function validOrigin(value: string | null, expected: string): boolean {
  if (value === null) {
    return false;
  }
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.origin === expected &&
      url.username === "" &&
      url.password === "" &&
      url.pathname === "/" &&
      url.search === "" &&
      url.hash === ""
    );
  } catch {
    return false;
  }
}
export async function postAdminLogin(
  request: Request,
  origin: string,
  login: LoginAdmin,
): Promise<Response> {
  const site = request.headers.get("Sec-Fetch-Site");
  if (
    new URL(request.url).origin !== origin ||
    !validOrigin(request.headers.get("Origin"), origin) ||
    (site !== null && site !== "same-origin")
  ) {
    return failure(403, "INVALID_REQUEST");
  }
  const sessionNames = (request.headers.get("Cookie") ?? "")
    .split(";")
    .filter(
      (part) => part.trim().split("=", 1)[0] === "__Host-bansho_admin_session",
    );
  if (sessionNames.length > 1) {
    return failure(403, "INVALID_REQUEST");
  }
  const browserToken = readCookie(
    request.headers.get("Cookie"),
    "__Host-bansho_admin_login",
  );
  if (!browserToken) {
    return failure(403, "INVALID_REQUEST");
  }
  const contentType = request.headers.get("Content-Type");
  if (
    !contentType ||
    !/^application\/json(?:\s*;\s*charset=utf-8)?$/iu.test(contentType)
  ) {
    return failure(415, "UNSUPPORTED_MEDIA_TYPE");
  }
  const reader = request.body?.getReader();
  if (!reader) {
    return failure(400, "INVALID_INPUT");
  }
  let size = 0;
  let text = "";
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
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
      if (size > 4096) {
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
    value = JSON.parse(text);
  } catch {
    return failure(400, "INVALID_INPUT");
  }
  const parsed = inputSchema.safeParse(value);
  if (!parsed.success) {
    return failure(400, "INVALID_INPUT");
  }
  const input = parsed.data;
  const fields: {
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
      { status: 400 },
    );
  }
  const result = await login.execute({
    userId: input.userId,
    password: input.password,
    requestId: input.requestId,
    csrfToken: input.csrfToken,
    browserToken,
  });
  switch (result.kind) {
    case "authenticated":
      return Response.json(
        { next: "/admin" },
        {
          headers: {
            "Set-Cookie": `__Host-bansho_admin_session=${result.sessionToken}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200`,
          },
        },
      );
    case "invalid-input":
      return failure(400, "INVALID_INPUT");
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
