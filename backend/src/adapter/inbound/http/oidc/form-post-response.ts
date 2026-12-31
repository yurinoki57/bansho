function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("'", "&#39;");
}
/** 検証済みcallbackへ標準form_postを返す。動的な値をスクリプトへ埋め込まない。 */
export function formPostResponse(
  callback: string,
  resourceName: string,
  fields: URLSearchParams,
): Response {
  const nonce = crypto.randomUUID().replaceAll("-", "");
  const inputs = Array.from(
    fields,
    ([name, value]) =>
      `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`,
  ).join("");
  return new Response(
    `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>番所</title><style nonce="${nonce}">*{box-sizing:border-box}body{margin:0;background:#0d1117;color:#e6edf3;font:14px/1.6 system-ui,sans-serif;color-scheme:dark}main{display:grid;min-height:100svh;padding:24px 16px;place-items:center}.login{width:100%;max-width:360px}.brand{display:flex;align-items:center;gap:8px;margin-bottom:16px}.mark{display:grid;width:32px;height:32px;border:1px solid #30363d;border-radius:6px;place-items:center;color:#9198a1;font-weight:600}.brand-name{font-size:18px;font-weight:600}.brand small{display:block;color:#9198a1;font-size:10px;letter-spacing:.12em}.card{padding:20px;border:1px solid #30363d;border-radius:6px;background:#161b22}h1{margin:0 0 16px;font-size:24px;font-weight:500;line-height:1.4;overflow-wrap:anywhere}p{margin:0 0 16px}button{min-width:0;max-width:100%;min-height:32px;padding:4px 12px;border:1px solid #3fb95066;border-radius:6px;font:500 14px/20px system-ui,sans-serif;background:#238636;color:#fff;cursor:pointer;overflow-wrap:anywhere;text-align:center;width:100%;margin-top:16px}button:hover{background:#2b753c}:focus-visible{outline:2px solid #58a6ff;outline-offset:2px}@media(max-width:480px){main{padding:16px}.card{padding:16px}}</style></head><body><main><section class="login"><div class="brand"><span class="mark" aria-hidden="true">番</span><div class="brand-name">番所<small>BANSHO</small></div></div><div class="card"><h1 tabindex="-1">${escapeHtml(resourceName)}へ移動しています</h1><p>自動で移動しない場合は「続ける」を押してください。</p><form method="post" action="${escapeHtml(callback)}" enctype="application/x-www-form-urlencoded">${inputs}<button type="submit">続ける</button></form></div></section></main><script nonce="${nonce}">document.querySelector('h1').focus();HTMLFormElement.prototype.submit.call(document.forms[0]);</script></body></html>`,
    {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        Pragma: "no-cache",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; form-action ${callback}; frame-ancestors 'none'; base-uri 'none'`,
      },
    },
  );
}
