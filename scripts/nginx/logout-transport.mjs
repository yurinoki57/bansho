import page from "./logout-page.mjs";
import auth from "./auth.mjs";
import protocol from "./logout-protocol.mjs";
import service from "./logout-service.mjs";
function privacy(r) {
  r.headersOut["Cache-Control"] = "no-store";
  r.headersOut["Referrer-Policy"] = "no-referrer";
  r.headersOut["X-Content-Type-Options"] = "nosniff";
}
function json(r, status, value) {
  r.headersOut["Content-Type"] = "application/json; charset=utf-8";
  r.return(status, JSON.stringify(value));
}
function method(r, path, expected) {
  privacy(r);
  if (r.method !== expected) {
    r.headersOut.Allow = expected;
    r.return(405);
    return false;
  }
  if (r.variables.request_uri.split("?", 1)[0] !== path) {
    r.return(400);
    return false;
  }
  return true;
}
function redirect(r, path, cookies) {
  if (cookies) {
    r.headersOut["Set-Cookie"] = Array.isArray(cookies) ? cookies : [cookies];
  }
  r.headersOut.Location = path;
  r.return(303, path);
}
function result(r, value, state) {
  if (value.kind === "changed" && state !== undefined) {
    const operation = protocol.selectOperation(r.headersIn.Cookie, state);
    value = {
      kind: "changed",
      cookie: protocol.operationCookie(operation, true),
    };
  }
  const status =
    value.kind === "changed"
      ? 409
      : value.kind === "expired"
        ? 403
        : value.kind === "partial" ||
            value.kind === "not-ended" ||
            value.kind === "not-cancelled" ||
            value.kind === "pending" ||
            value.kind === "limit"
          ? 409
          : 200;
  if (value.cookie) {
    r.headersOut["Set-Cookie"] = [value.cookie];
  }
  if (!page.render(r, status, value.kind, state)) {
    json(r, status, { status: value.kind });
  }
}
/** 固定入口で対象を準備するだけ。OPへ移るまではセッションもRP Cookieも終了しない。 */
async function start(r) {
  if (!method(r, "/bansho/logout", "GET")) {
    return;
  }
  if (r.variables.args) {
    if (!page.render(r, 400, "invalid")) {
      r.return(400);
    }
    return;
  }
  try {
    const value = await service.prepare(r, Date.now(), Date.now);
    if (value.kind === "prepared") {
      redirect(r, value.next, value.cookie);
    } else {
      result(r, value);
    }
  } catch (error) {
    void error;
    if (!page.render(r, 503, "unknown", undefined)) {
      json(r, 503, { status: "unknown" });
    }
  }
}
function state(r) {
  return protocol.stateQuery(r.variables.args || "");
}
async function callback(r) {
  if (!method(r, "/bansho/logout/callback", "GET")) {
    return;
  }
  let current;
  try {
    current = state(r);
    protocol.selectOperation(r.headersIn.Cookie, current);
  } catch (error) {
    void error;
    if (!page.render(r, 400, "invalid")) {
      r.return(400);
    }
    return;
  }
  try {
    const value = await service.signout(r, current, Date.now());
    if (value.kind === "signout") {
      redirect(r, value.destination, value.cookies);
    } else {
      result(r, value, current);
    }
  } catch (error) {
    void error;
    if (
      !page.render(
        r,
        503,
        "unknown",
        typeof current === "string" ? current : undefined,
      )
    ) {
      json(r, 503, { status: "unknown" });
    }
  }
}
/** 別の要求でRP Cookie欠落とRP未認証を確認してからだけ完了を返す。公開内容に操作証明やtokenを含めない。 */
async function completed(r) {
  if (!method(r, "/bansho/logout/result", "GET")) {
    return;
  }
  let current;
  try {
    current = state(r);
    protocol.selectOperation(r.headersIn.Cookie, current);
  } catch (error) {
    void error;
    if (!page.render(r, 400, "invalid")) {
      r.return(400);
    }
    return;
  }
  try {
    result(r, await service.observe(r, current, Date.now()), current);
  } catch (error) {
    void error;
    if (
      !page.render(
        r,
        503,
        "unknown",
        typeof current === "string" ? current : undefined,
      )
    ) {
      json(r, 503, { status: "unknown" });
    }
  }
}
async function cancelled(r) {
  if (!method(r, "/bansho/logout/cancel", "GET")) {
    return;
  }
  let current;
  try {
    current = state(r);
    protocol.selectOperation(r.headersIn.Cookie, current);
  } catch (error) {
    void error;
    if (!page.render(r, 400, "invalid")) {
      r.return(400);
    }
    return;
  }
  try {
    const value = await service.cancelled(r, current);
    if (value.kind === "cancelled") {
      redirect(r, "/", value.cookie);
    } else {
      result(r, value);
    }
  } catch (error) {
    void error;
    if (
      !page.render(
        r,
        503,
        "unknown",
        typeof current === "string" ? current : undefined,
      )
    ) {
      json(r, 503, { status: "unknown" });
    }
  }
}
/** RPの残る終了処理を本人が再実行する境界。同一Origin・専用Cookie・独立CSRFを全て照合する。 */
async function resume(r) {
  if (!method(r, "/bansho/logout/continue", "POST")) {
    return;
  }
  if (
    r.variables.args ||
    r.headersIn.Origin !== r.variables.bansho_resource_origin ||
    (r.headersIn["Sec-Fetch-Site"] &&
      r.headersIn["Sec-Fetch-Site"] !== "same-origin") ||
    !/^application\/json(?:;\s*charset=utf-8)?$/i.test(
      r.headersIn["Content-Type"] || "",
    )
  ) {
    r.return(403);
    return;
  }
  let body;
  try {
    body = auth.strictJson(r.requestBuffer);
    if (
      !body ||
      Array.isArray(body) ||
      typeof body !== "object" ||
      Object.keys(body).length !== 2 ||
      typeof body.state !== "string" ||
      typeof body.csrfToken !== "string"
    ) {
      throw new Error("Invalid body");
    }
    const operation = protocol.selectOperation(r.headersIn.Cookie, body.state);
    if (operation.csrfToken !== body.csrfToken) {
      throw new Error("Invalid CSRF");
    }
  } catch (error) {
    void error;
    r.return(403);
    return;
  }
  try {
    const value = await service.signout(r, body.state, Date.now());
    if (value.kind === "signout") {
      r.headersOut["Set-Cookie"] = value.cookies;
      json(r, 200, { status: "signout", next: value.destination });
    } else {
      result(r, value, body.state);
    }
  } catch (error) {
    void error;
    if (!page.render(r, 503, "unknown", body.state)) {
      json(r, 503, { status: "unknown" });
    }
  }
}
export default { start, callback, completed, cancelled, resume };
