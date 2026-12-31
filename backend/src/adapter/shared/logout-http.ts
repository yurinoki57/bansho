import { parseStrictJson } from "./strict-json";
export const LOGOUT_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};
export function logoutFailure(kind: string): Response {
  const [status, code] =
    kind === "unavailable"
      ? [503, "LOGOUT_UNAVAILABLE"]
      : kind === "target-changed"
        ? [409, "LOGOUT_TARGET_CHANGED"]
        : kind === "expired-request"
          ? [403, "LOGOUT_REQUEST_EXPIRED"]
          : kind === "invalid-client"
            ? [401, "invalid_client"]
            : [400, "INVALID_REQUEST"];
  return Response.json(
    { error: { code } },
    {
      status,
      headers: {
        ...LOGOUT_HEADERS,
        ...(kind === "invalid-client"
          ? { "WWW-Authenticate": 'Basic realm="Bansho"' }
          : {}),
      },
    },
  );
}
/** 認証情報を含む本文を上限付きで読み、重複キー・未知構造の検証は各endpointに渡す。 */
export async function readLogoutJson(
  request: Request,
): Promise<
  | { readonly kind: "value"; readonly value: unknown }
  | { readonly kind: "response"; readonly response: Response }
> {
  if (request.method !== "POST") {
    return {
      kind: "response",
      response: Response.json(
        { error: { code: "METHOD_NOT_ALLOWED" } },
        { status: 405, headers: { ...LOGOUT_HEADERS, Allow: "POST" } },
      ),
    };
  }
  if (new URL(request.url).search !== "") {
    return { kind: "response", response: logoutFailure("invalid-request") };
  }
  if (
    !/^application\/json(?:\s*;\s*charset=utf-8)?$/iu.test(
      request.headers.get("Content-Type") ?? "",
    )
  ) {
    return {
      kind: "response",
      response: Response.json(
        { error: { code: "UNSUPPORTED_MEDIA_TYPE" } },
        { status: 415, headers: LOGOUT_HEADERS },
      ),
    };
  }
  const reader = request.body?.getReader();
  if (!reader) {
    return { kind: "response", response: logoutFailure("invalid-request") };
  }
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let text = "",
    size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      const bytes: unknown = chunk.value;
      if (!(bytes instanceof Uint8Array)) {
        return { kind: "response", response: logoutFailure("invalid-request") };
      }
      size += bytes.byteLength;
      if (size > 8192) {
        await reader.cancel();
        return {
          kind: "response",
          response: Response.json(
            { error: { code: "BODY_TOO_LARGE" } },
            { status: 413, headers: LOGOUT_HEADERS },
          ),
        };
      }
      text += decoder.decode(bytes, { stream: true });
    }
    text += decoder.decode();
    return { kind: "value", value: parseStrictJson(text, 8192) };
  } catch {
    return { kind: "response", response: logoutFailure("invalid-request") };
  } finally {
    reader.releaseLock();
  }
}
