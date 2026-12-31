// 隔離コンテナ専用。RP/OPは固定応答で、実OPとの相互運用の代用にはしない。
import fs from "fs";
const data = JSON.parse(fs.readFileSync("/probe/identity.json", "utf8"));
function rp(r) {
  const mode = r.headersIn["X-Probe-Case"];
  if (r.method !== "GET" || r.variables.args || r.requestText) {
    r.return(500);
    return;
  }
  if (mode === "rp401") {
    r.return(401);
    return;
  }
  if (mode === "rp403") {
    r.return(403);
    return;
  }
  if (mode === "rp204") {
    r.return(204);
    return;
  }
  r.headersOut["X-Auth-Request-Access-Token"] =
    mode === "token-duplicate" ? [data.token, data.token] : data.token;
  r.headersOut["X-Auth-Request-User"] = data.subject;
  r.return(202);
}
async function op(r) {
  const mode = r.headersIn["X-Probe-Case"];
  if (
    r.method !== "POST" ||
    r.variables.args ||
    r.requestText !== "token=" + data.token + "&token_type_hint=access_token" ||
    r.headersIn.Authorization !== data.basic ||
    r.headersIn.Cookie ||
    r.headersIn["X-Auth-Request-User"] ||
    r.headersIn["CF-Access-Client-Secret"] ||
    r.headersIn["Content-Type"] !== "application/x-www-form-urlencoded"
  ) {
    r.return(500);
    return;
  }
  if (mode === "timeout") {
    await new Promise((resolve) => setTimeout(resolve, 6000));
  }
  if (mode === "op503") {
    r.return(503);
    return;
  }
  if (mode === "redirect") {
    r.headersOut.Location = "/";
    r.return(302);
    return;
  }
  r.headersOut["Content-Type"] =
    mode === "html" ? "text/html" : "application/json";
  const value = {
    active: true,
    client_id: "probe-client",
    aud: "probe-resource",
    sub: data.subject,
    scope: "openid profile",
    exp: Math.floor(Date.now() / 1000) + 60,
  };
  if (mode === "inactive") {
    value.active = false;
  }
  if (mode === "expired") {
    value.exp = Math.floor(Date.now() / 1000);
  }
  if (mode === "wrong-client") {
    value.client_id = "other";
  }
  if (mode === "wrong-sub") {
    value.sub = "other";
  }
  if (mode === "wrong-aud") {
    value.aud = "other";
  }
  if (mode === "wrong-scope") {
    value.scope = "profile";
  }
  if (mode === "bad-type") {
    value.exp = "invalid";
  }
  if (mode === "duplicate-json") {
    r.return(200, '{"active":false,"act\\u0069ve":true}');
    return;
  }
  if (mode === "malformed-json") {
    r.return(200, "{");
    return;
  }
  if (mode === "bad-utf8") {
    r.return(200, Buffer.from([0xc0, 0xaf]));
    return;
  }
  if (mode === "oversized") {
    r.return(200, " ".repeat(8193));
    return;
  }
  if (mode === "transport-limit") {
    r.return(200, " ".repeat(17000));
    return;
  }
  r.return(200, JSON.stringify(value));
}
function app(r) {
  const mode = r.headersIn["X-Probe-Case"];
  if (mode === "app401") {
    r.return(401, "app401");
    return;
  }
  if (mode === "app500") {
    r.return(500, "app500");
    return;
  }
  r.headersOut["Content-Type"] = "application/json";
  r.return(
    200,
    JSON.stringify({
      method: r.method,
      body: r.requestText || "",
      clean:
        !r.headersIn.Authorization &&
        !r.headersIn.Cookie &&
        !r.headersIn["X-Auth-Request-Access-Token"] &&
        !r.headersIn["X-Auth-Request-User"] &&
        !r.headersIn["CF-Access-Client-Secret"],
    }),
  );
}
function version(r) {
  r.return(200, njs.version);
}
export default { rp, op, app, version };
