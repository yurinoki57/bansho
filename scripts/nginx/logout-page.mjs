import protocol from "./logout-protocol.mjs";
function escape(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/'/g, "&#39;");
}
/** 公開結果画面は固定bundleだけを読み、操作の秘密はHttpOnly Cookieに留める。JSONを要求するAPIクライアントと画面の応答を区別する。 */
function render(r, status, kind, state) {
  if ((r.headersIn.Accept || "").indexOf("text/html") < 0) {
    return false;
  }
  var phase =
    kind === "complete" ||
    kind === "partial" ||
    kind === "changed" ||
    kind === "expired" ||
    kind === "absent" ||
    kind === "invalid"
      ? kind
      : "unknown";
  var csrf = "";
  if (state) {
    try {
      csrf = protocol.selectOperation(r.headersIn.Cookie, state).csrfToken;
    } catch (error) {
      void error;
    }
  }
  r.headersOut["Content-Type"] = "text/html; charset=utf-8";
  r.headersOut["Content-Security-Policy"] =
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
  r.headersOut.Vary = "Accept";
  r.return(
    status,
    '<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>番所</title><link rel="stylesheet" href="/bansho/logout/assets/admin.css"><script type="module" src="/bansho/logout/assets/admin.js"></script></head><body><div id="root" data-page="rp-logout" data-phase="' +
      phase +
      '" data-state="' +
      escape(state || "") +
      '" data-csrf-token="' +
      escape(csrf) +
      '" data-issuer="' +
      escape(r.variables.bansho_issuer) +
      '" data-resource-origin="' +
      escape(r.variables.bansho_resource_origin) +
      '"></div></body></html>',
  );
  return true;
}
export default { render };
