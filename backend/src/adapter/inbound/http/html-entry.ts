export type HtmlEntry =
  | { readonly page: "password-reset"; readonly csrfToken: string }
  | {
      readonly page: "account";
      readonly operationId: string;
      readonly logoutToken: string;
      readonly section: "email" | "home" | "profile" | "security" | "password";
      readonly version: string;
      readonly csrfToken: string;
      readonly userId: string;
      readonly displayName: string;
      readonly emailStatus: "verified" | "pending" | "empty";
      readonly email: string;
      readonly emailRequest: string;
    }
  | {
      readonly page: "account-login";
      readonly requestId: string;
      readonly csrfToken: string;
      readonly reason: "" | "expired";
    }
  | {
      readonly page: "general-logout";
      readonly operationId: string;
      readonly csrfToken: string;
      readonly userId: string;
      readonly displayName: string;
      readonly resourceOrigin: string;
      readonly state: string;
      readonly rpBound: "true" | "false";
      readonly alreadyEnded: "true" | "false";
    }
  | {
      readonly page: "general-logout-error";
      readonly reason:
        "absent" | "expired" | "invalid" | "changed" | "unavailable";
    }
  | {
      readonly page: "admin-logout";
      readonly operationId: string;
      readonly csrfToken: string;
      readonly userId: string;
    }
  | {
      readonly page: "admin-logout-error";
      readonly reason: "absent" | "expired" | "invalid" | "unavailable";
    }
  | {
      readonly page:
        | "admin"
        | "unavailable"
        | "user-login-invalid"
        | "user-login-unavailable";
    }
  | {
      readonly page: "user-login-expired";
      readonly displayName: string;
      readonly resourceOrigin: string;
    }
  | {
      readonly page: "user-login";
      readonly displayName: string;
      readonly resourceOrigin: string;
      readonly requestId: string;
      readonly csrfToken: string;
      readonly authorizationRequestId: string;
      readonly reason: "" | "expired";
    }
  | {
      readonly page: "login";
      readonly requestId: string;
      readonly csrfToken: string;
      readonly reason: "" | "expired" | "logged-out";
    };
function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("'", "&#39;");
}
export function htmlEntry(input: HtmlEntry, status = 200): Response {
  const attributes =
    input.page === "login"
      ? ` data-request-id="${escapeAttribute(input.requestId)}" data-csrf-token="${escapeAttribute(input.csrfToken)}" data-reason="${input.reason}"`
      : "";
  const userAttributes =
    input.page === "user-login" || input.page === "user-login-expired"
      ? ` data-display-name="${escapeAttribute(input.displayName)}" data-resource-origin="${escapeAttribute(input.resourceOrigin)}"` +
        (input.page === "user-login"
          ? ` data-request-id="${escapeAttribute(input.requestId)}" data-csrf-token="${escapeAttribute(input.csrfToken)}" data-authorization-request-id="${escapeAttribute(input.authorizationRequestId)}" data-reason="${input.reason}"`
          : "")
      : "";
  const logoutAttributes =
    input.page === "admin-logout"
      ? ` data-operation-id="${escapeAttribute(input.operationId)}" data-csrf-token="${escapeAttribute(input.csrfToken)}" data-user-id="${escapeAttribute(input.userId)}"`
      : input.page === "admin-logout-error"
        ? ` data-reason="${input.reason}"`
        : "";
  const generalAttributes =
    input.page === "password-reset" ||
    input.page === "account" ||
    input.page === "account-login" ||
    input.page === "general-logout" ||
    input.page === "general-logout-error"
      ? Object.entries(input)
          .filter(([key]) => key !== "page")
          .map(
            ([key, value]) =>
              ` data-${key.replace(/[A-Z]/gu, (c) => "-" + c.toLowerCase())}="${escapeAttribute(value)}"`,
          )
          .join("")
      : "";
  // HTMLごとにテーマと部品のstyleだけを許可する。OIDCのnonceとは共有しない。
  const nonce = crypto.randomUUID().replaceAll("-", "");
  return new Response(
    `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>番所</title><link rel="stylesheet" href="/assets/admin.css"><script nonce="${nonce}" type="module" src="/assets/admin.js"></script></head><body><div id="root" data-page="${input.page}"${attributes}${userAttributes}${logoutAttributes}${generalAttributes}></div></body></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        Pragma: "no-cache",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": `default-src 'none'; script-src 'self'; style-src 'self' 'nonce-${nonce}'; img-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
        "Referrer-Policy": "no-referrer",
      },
    },
  );
}
