/** RPの認証結果と最新のIntrospectionを照合する。許可は全条件が成立した204だけ。 */
async function decide(r, rpPath) {
  if (rpPath === undefined) {
    rpPath = "/_bansho_rp_auth";
  }
  try {
    const client = r.variables.bansho_client_id;
    const audience = r.variables.bansho_audience;
    if (!identifier(client) || !identifier(audience)) {
      return 503;
    }
    const rp = await r.subrequest(rpPath, {
      method: "GET",
      args: "",
      body: "",
    });
    if (rp.status === 401 || rp.status === 403) {
      return rp.status;
    }
    if (rp.status !== 202) {
      return 503;
    }
    const token = singleHeader(rp, "x-auth-request-access-token");
    const subject = singleHeader(rp, "x-auth-request-user");
    if (
      typeof token !== "string" ||
      token.length !== 43 ||
      /[^A-Za-z0-9_-]/.test(token) ||
      !/[AEIMQUYcgkosw048]/.test(token[42]) ||
      typeof subject !== "string" ||
      subject.length !== 36 ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
        subject,
      )
    ) {
      return 503;
    }
    const response = await r.subrequest("/_bansho_introspect", {
      method: "POST",
      args: "",
      body:
        "token=" + encodeURIComponent(token) + "&token_type_hint=access_token",
    });
    // nginxの専用Content-TypeフィールドはrawHeadersOutに含まれないため、専用getterで読む。
    const type = response.headersOut["Content-Type"];
    if (
      response.status !== 200 ||
      typeof type !== "string" ||
      !/^application\/json(?:;\s*charset=utf-8)?$/i.test(type)
    ) {
      return 503;
    }
    const value = strictJson(response.responseBuffer);
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      typeof value.active !== "boolean"
    ) {
      return 503;
    }
    if (!value.active) {
      return 401;
    }
    if (
      typeof value.client_id !== "string" ||
      typeof value.sub !== "string" ||
      typeof value.aud !== "string" ||
      typeof value.scope !== "string" ||
      !Number.isSafeInteger(value.exp)
    ) {
      return 503;
    }
    if (value.exp <= Math.floor(Date.now() / 1000)) {
      return 401;
    }
    const scopes = value.scope.split(" ");
    if (
      value.client_id !== client ||
      value.aud !== audience ||
      value.sub !== subject ||
      scopes.indexOf("openid") === -1 ||
      scopes.length > 2 ||
      scopes.some(
        (scope, index) =>
          (scope !== "openid" && scope !== "profile") ||
          scopes.indexOf(scope) !== index,
      )
    ) {
      return 403;
    }
    return 204;
  } catch (error) {
    void error;
    // 通信失敗・不正応答を許可へ変えず、秘密を含み得る例外も記録しない。
    return 503;
  }
}

function identifier(value) {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= 64 &&
    !/[^A-Za-z0-9_-]/.test(value)
  );
}

function singleHeader(response, name) {
  const headers = response.rawHeadersOut;
  if (!Array.isArray(headers)) {
    throw new Error("Invalid headers");
  }
  let value;
  for (let i = 0; i < headers.length; i++) {
    if (headers[i][0].toLowerCase() === name) {
      if (value !== undefined) {
        throw new Error("Duplicate header");
      }
      value = headers[i][1];
    }
  }
  return value;
}

function strictJson(bytes) {
  if (
    !Buffer.isBuffer(bytes) ||
    bytes.length > 8192 ||
    (bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191)
  ) {
    throw new Error("Invalid JSON input");
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const value = JSON.parse(text);
  // native JSON.parseに文法と復号を任せ、エスケープ表記を含む重複キーだけを追加で拒否する。
  // njsでも利用できるAPIに限定し、Node専用の共通実装を読み込まない。
  const objects = [];
  const tokens = /"(?:\\.|[^"\\])*"|[{}]/g;
  let match;
  while ((match = tokens.exec(text)) !== null) {
    const token = match[0];
    if (token === "{") {
      objects.push(Object.create(null));
    } else if (token === "}") {
      objects.pop();
    } else if (/^\s*:/.test(text.slice(match.index + token.length))) {
      const key = JSON.parse(token);
      const keys = objects[objects.length - 1];
      if (!keys || Object.prototype.hasOwnProperty.call(keys, key)) {
        throw new Error("Duplicate JSON key");
      }
      keys[key] = true;
    }
  }
  return value;
}

/** subrequestの保存上限に達する前に8193バイトで切り、超過をJSON判定で障害にする。 */
function beginResponse(r) {
  delete r.headersOut["Content-Length"];
  r.variables.bansho_response_bytes = "0";
}
function limitResponse(r, data, flags) {
  const used = Number(r.variables.bansho_response_bytes);
  const remaining = Math.max(0, 8193 - used);
  const output = data.subarray(0, remaining);
  r.variables.bansho_response_bytes = String(used + output.length);
  r.sendBuffer(output, flags);
}
/** auth_request用のHTTP入口。通常の保護要求とcallback候補で同じオンライン判断を使う。 */
async function verify(r) {
  const status = await decide(r, "/_bansho_rp_auth");
  r.return(status);
}
/** njsのin-memory subrequestからさらにsubrequestは作れないため、callback本体のrequestで判断し、Cookie中継前に数値の結果だけを返す。 */
async function checkCandidate(r) {
  return await decide(r, "/_bansho_rp_candidate_auth");
}
export default {
  verify,
  checkCandidate,
  beginResponse,
  limitResponse,
  strictJson,
};
