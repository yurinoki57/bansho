import { LOGOUT_HEADERS } from "../../../shared/logout-http";
export type LogoutRequestParameters = {
  readonly clientId: string | undefined;
  readonly redirectUri: string | undefined;
  readonly state: string | undefined;
  readonly hint: string | undefined;
};
/**
 * 標準Logout EndpointのGET query／POST formを、画面準備へ渡すパラメーターへ変換する。
 * この段階ではCookieを認証とせず、対象の終了・転送も行わない。別OriginのPOST後の確認GETへの接続は画面入口が担当する。
 */
export async function readLogoutRequest(
  request: Request,
): Promise<
  | { readonly kind: "parsed"; readonly parameters: LogoutRequestParameters }
  | { readonly kind: "rejected"; readonly response: Response }
> {
  const rejected = (
    status: number,
    code: string,
    extra: HeadersInit = {},
  ): { readonly kind: "rejected"; readonly response: Response } => ({
    kind: "rejected",
    response: Response.json(
      { error: { code } },
      {
        status,
        headers: {
          ...LOGOUT_HEADERS,
          ...Object.fromEntries(new Headers(extra)),
        },
      },
    ),
  });
  if (request.method !== "GET" && request.method !== "POST") {
    return rejected(405, "METHOD_NOT_ALLOWED", { Allow: "GET, POST" });
  }
  let text = new URL(request.url).search.slice(1);
  if (request.method === "POST") {
    if (text !== "") {
      return rejected(400, "INVALID_REQUEST");
    }
    if (
      !/^application\/x-www-form-urlencoded(?:\s*;\s*charset=utf-8)?$/iu.test(
        request.headers.get("Content-Type") ?? "",
      )
    ) {
      return rejected(415, "UNSUPPORTED_MEDIA_TYPE");
    }
    const reader = request.body?.getReader();
    if (reader) {
      const decoder = new TextDecoder("utf-8", {
        fatal: true,
        ignoreBOM: true,
      });
      let size = 0;
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) {
            break;
          }
          const bytes: unknown = chunk.value;
          if (!(bytes instanceof Uint8Array)) {
            return rejected(400, "INVALID_REQUEST");
          }
          size += bytes.byteLength;
          if (size > 16384) {
            await reader.cancel();
            return rejected(413, "BODY_TOO_LARGE");
          }
          text += decoder.decode(bytes, { stream: true });
        }
        text += decoder.decode();
      } catch {
        return rejected(400, "INVALID_REQUEST");
      } finally {
        reader.releaseLock();
      }
    }
  }
  if (new TextEncoder().encode(text).byteLength > 16384) {
    return rejected(413, "BODY_TOO_LARGE");
  }
  const parts = text === "" ? [] : text.split("&"),
    known = new Set([
      "client_id",
      "post_logout_redirect_uri",
      "state",
      "id_token_hint",
      "logout_hint",
      "ui_locales",
    ]),
    values = new Map<string, string>();
  if (parts.length > 32) {
    return rejected(400, "INVALID_REQUEST");
  }
  try {
    for (const part of parts) {
      const equal = part.indexOf("="),
        decode = (s: string): string =>
          decodeURIComponent(s.replace(/\+/gu, " "));
      const key = decode(equal < 0 ? part : part.slice(0, equal)),
        value = decode(equal < 0 ? "" : part.slice(equal + 1));
      if (known.has(key)) {
        if (values.has(key)) {
          return rejected(400, "INVALID_REQUEST");
        }
        values.set(key, value);
      }
    }
  } catch {
    return rejected(400, "INVALID_REQUEST");
  }
  return {
    kind: "parsed",
    parameters: {
      clientId: values.get("client_id"),
      redirectUri: values.get("post_logout_redirect_uri"),
      state: values.get("state"),
      hint: values.get("id_token_hint"),
    },
  };
}
