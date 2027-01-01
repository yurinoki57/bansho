import type { GetOidcUserInfo } from "../../../../application/ports/inbound/get-oidc-userinfo";
function failure(
  error: string,
  status: number,
  extra: HeadersInit = {},
): Response {
  const headers = new Headers(extra);
  headers.set("Cache-Control", "no-store");
  headers.set("Pragma", "no-cache");
  headers.set("X-Content-Type-Options", "nosniff");
  return Response.json({ error }, { status, headers });
}
async function emptyBody(request: Request): Promise<boolean> {
  const reader = request.body?.getReader();
  if (!reader) {
    return true;
  }
  try {
    for (;;) {
      const read = await reader.read();
      if (read.done) {
        return true;
      }
      const bytes: unknown = read.value;
      if (!(bytes instanceof Uint8Array) || bytes.byteLength > 0) {
        await reader.cancel();
        return false;
      }
    }
  } catch {
    return false;
  } finally {
    reader.releaseLock();
  }
}
export async function getOidcUserInfo(
  request: Request,
  info: GetOidcUserInfo,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "POST") {
    return failure("invalid_request", 405, { Allow: "GET, POST" });
  }
  if (new URL(request.url).search !== "" || !(await emptyBody(request))) {
    return failure("invalid_request", 400);
  }
  const authorization = request.headers.get("Authorization");
  const token =
    authorization !== null && authorization.length <= 4103
      ? /^Bearer ([A-Za-z0-9._~+/-]+=*)$/iu.exec(authorization)?.[1]
      : undefined;
  if (!token) {
    return failure("invalid_token", 401, {
      "WWW-Authenticate": 'Bearer realm="Bansho", error="invalid_token"',
    });
  }
  const result = await info.execute({
    requestOrigin: new URL(request.url).origin,
    token,
  });
  switch (result.kind) {
    case "claims":
      return Response.json(
        {
          sub: result.subject,
          ...(result.name === undefined ? {} : { name: result.name }),
          ...(result.preferredUsername === undefined
            ? {}
            : { preferred_username: result.preferredUsername }),
        },
        {
          headers: {
            "Cache-Control": "no-store",
            Pragma: "no-cache",
            "X-Content-Type-Options": "nosniff",
          },
        },
      );
    case "invalid-token":
      return failure("invalid_token", 401, {
        "WWW-Authenticate": 'Bearer realm="Bansho", error="invalid_token"',
      });
    case "insufficient-scope":
      return failure("insufficient_scope", 403, {
        "WWW-Authenticate":
          'Bearer realm="Bansho", error="insufficient_scope", scope="openid"',
      });
    case "unavailable":
      return failure("temporarily_unavailable", 503);
  }
}
