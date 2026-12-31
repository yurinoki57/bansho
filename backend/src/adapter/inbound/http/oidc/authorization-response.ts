import { formPostResponse } from "./form-post-response";
interface OidcHttpResponse {
  readonly resourceName: string;
  readonly redirectUri: string;
  readonly responseMode: "query" | "form_post";
  readonly issuer: string;
  readonly state: string | undefined;
  readonly code: string | undefined;
  readonly error: string | undefined;
}
export function oidcLocalFailure(status: 400 | 503): Response {
  return Response.json(
    {
      error: { code: status === 400 ? "INVALID_REQUEST" : "AUTH_UNAVAILABLE" },
    },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        Pragma: "no-cache",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}
export function authorizationResponse(value: OidcHttpResponse): Response {
  const fields = new URLSearchParams();
  if (value.code !== undefined) {
    fields.set("code", value.code);
  }
  if (value.error !== undefined) {
    fields.set("error", value.error);
    fields.set(
      "error_description",
      "The authorization request could not be completed.",
    );
  }
  if (value.state !== undefined) {
    fields.set("state", value.state);
  }
  fields.set("iss", value.issuer);
  if (value.responseMode === "form_post") {
    return formPostResponse(value.redirectUri, value.resourceName, fields);
  }
  const url = new URL(value.redirectUri);
  for (const [key, item] of fields) {
    url.searchParams.set(key, item);
  }
  return new Response(null, {
    status: 302,
    headers: {
      Location: url.href,
      "Cache-Control": "no-store",
      Pragma: "no-cache",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
/** 本人確認後の案内にはアプリ名・ユーザー情報や再試行用のパラメーターを含めない。 */
export function authorizationNotice(status: 403 | 503): Response {
  const nonce = crypto.randomUUID().replaceAll("-", "");
  const content =
    status === 403
      ? "<h1>このアプリは使えません</h1><p>管理者にお問い合わせください。</p>"
      : "<h1>今はログインできません</h1><p>時間をおいて再度お試しください。</p>";
  return new Response(
    `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>番所</title><style nonce="${nonce}">*{box-sizing:border-box}body{margin:0;background:#0d1117;color:#e6edf3;font:14px/1.75 system-ui,sans-serif}
main{max-width:456px;margin:clamp(44px,14vh,144px) auto 32px;padding:0 16px}
header{font-weight:700;font-size:18px;margin-bottom:16px}
article{border:1px solid #30363d;border-radius:8px;background:#161b22;padding:clamp(16px,4vw,28px)}
h1{font-size:clamp(18px,5vw,21px);line-height:1.5;margin:0;text-wrap:balance}
p{margin:8px 0 0;color:#b4bec9;text-wrap:pretty}</style></head><body><main><header>番所</header><article>${content}</article></main></body></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
      },
    },
  );
}
