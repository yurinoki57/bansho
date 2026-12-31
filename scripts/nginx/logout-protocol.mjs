import input from "./boundary-input.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const RANDOM = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const PREFIX = "__Host-bansho_logout_";

function exact(value, keys) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(value, key))
  );
}
function random(value) {
  return typeof value === "string" && RANDOM.test(value);
}
/** ブラウザーの操作証明だけを抽出する。公開stateは照合用に同じCookieへ保持し、証明と混同しない。 */
function operations(text) {
  if (text === undefined || text === "") {
    return [];
  }
  if (typeof text !== "string" || text.length > 32768) {
    throw new Error("Invalid cookies");
  }
  const seen = Object.create(null),
    result = [];
  const fields = text.split(";");
  for (let fieldIndex = 0; fieldIndex < fields.length; fieldIndex++) {
    const raw = fields[fieldIndex];
    const field = raw.trim(),
      split = field.indexOf("=");
    if (split < 1) {
      throw new Error("Invalid cookies");
    }
    const name = field.slice(0, split),
      value = field.slice(split + 1);
    if (
      !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) ||
      /[^\x21-\x3a\x3c-\x7e]/.test(value) ||
      seen[name]
    ) {
      throw new Error("Invalid cookies");
    }
    seen[name] = true;
    if (name.indexOf(PREFIX) === 0) {
      const id = name.slice(PREFIX.length),
        parts = value.split(".");
      if (
        !UUID.test(id) ||
        parts.length !== 3 ||
        !random(parts[0]) ||
        !random(parts[1]) ||
        !random(parts[2]) ||
        parts[2] === parts[0] ||
        parts[2] === parts[1] ||
        parts[0] === parts[1]
      ) {
        throw new Error("Invalid operation cookie");
      }
      result.push({
        operationId: id,
        browserProof: parts[0],
        state: parts[1],
        csrfToken: parts[2],
      });
    }
  }
  if (result.length > 8) {
    throw new Error("Too many operations");
  }
  return result;
}
function operationCookie(operation, clear) {
  if (
    !UUID.test(operation.operationId) ||
    !random(operation.browserProof) ||
    !random(operation.state) ||
    !random(operation.csrfToken)
  ) {
    throw new Error("Invalid operation");
  }
  return (
    PREFIX +
    operation.operationId +
    "=" +
    (clear
      ? ""
      : operation.browserProof +
        "." +
        operation.state +
        "." +
        operation.csrfToken) +
    "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=" +
    (clear ? "0" : "600")
  );
}
/** OPの準備応答を固定client・戻り先と照合する。入力されたURLをそのまま転送先として信用しない。 */
function prepared(value, issuer, resource, clientId, now) {
  if (
    !exact(value, [
      "kind",
      "operationId",
      "state",
      "browserProof",
      "next",
      "expiresAt",
    ]) ||
    value.kind !== "prepared" ||
    !UUID.test(value.operationId) ||
    !random(value.state) ||
    !random(value.browserProof) ||
    value.state === value.browserProof ||
    !Number.isSafeInteger(value.expiresAt) ||
    value.expiresAt <= now ||
    value.expiresAt > now + 600000 ||
    typeof value.next !== "string" ||
    value.next.indexOf(issuer + "/oidc/logout?") !== 0
  ) {
    throw new Error("Invalid preparation response");
  }
  const query = input.parseQuery(
    value.next.slice((issuer + "/oidc/logout?").length),
    4096,
  );
  if (
    !exact(query, ["client_id", "post_logout_redirect_uri", "state"]) ||
    query.client_id !== clientId ||
    query.post_logout_redirect_uri !== resource + "/bansho/logout/callback" ||
    query.state !== value.state
  ) {
    throw new Error("Invalid logout destination");
  }
  return {
    operationId: value.operationId,
    browserProof: value.browserProof,
    state: value.state,
    next:
      issuer +
      "/oidc/logout?client_id=" +
      encodeURIComponent(clientId) +
      "&post_logout_redirect_uri=" +
      encodeURIComponent(resource + "/bansho/logout/callback") +
      "&state=" +
      value.state,
  };
}
function observation(value) {
  if (
    !exact(value, ["kind", "status", "targetMatches", "expiresAt"]) ||
    value.kind !== "observed" ||
    ["prepared", "ended", "complete", "cancelled"].indexOf(value.status) < 0 ||
    typeof value.targetMatches !== "boolean" ||
    !Number.isSafeInteger(value.expiresAt)
  ) {
    throw new Error("Invalid status response");
  }
  return value;
}
function stateQuery(text) {
  const query = input.parseQuery(text, 1024);
  if (!exact(query, ["state"]) || !random(query.state)) {
    throw new Error("Invalid state");
  }
  return query.state;
}
function selectOperation(cookie, state) {
  const found = operations(cookie).filter(
    (operation) => operation.state === state,
  );
  if (found.length !== 1) {
    throw new Error("Missing operation");
  }
  return found[0];
}
function headers(reply, name) {
  if (!Array.isArray(reply.rawHeadersOut)) {
    throw new Error("Invalid headers");
  }
  return reply.rawHeadersOut
    .filter((field) => field[0].toLowerCase() === name)
    .map((field) => field[1]);
}
/** 標準RPが認証した内部tokenだけを受け取り、外部要求のAuthorizationやqueryは使わない。 */
function rpIdentity(reply) {
  if (reply.status === 401 || reply.status === 403) {
    return null;
  }
  const token = headers(reply, "x-auth-request-access-token"),
    subject = headers(reply, "x-auth-request-user");
  if (
    reply.status !== 202 ||
    token.length !== 1 ||
    !random(token[0]) ||
    subject.length !== 1 ||
    !UUID.test(subject[0])
  ) {
    throw new Error("Invalid RP authentication");
  }
  return { accessToken: token[0], subject: subject[0] };
}
/** sign_out応答は固定戻り先とRP所有Cookieの削除だけを許可する。全対象の削除がなければ一件も中継しない。 */
function deletionCookies(reply, destination, currentCookie, now) {
  if (now === undefined) {
    now = Date.now();
  }
  const location = headers(reply, "location"),
    cookies = headers(reply, "set-cookie");
  if (
    reply.status !== 302 ||
    location.length !== 1 ||
    location[0] !== destination ||
    cookies.length > 32
  ) {
    throw new Error("Invalid RP sign out");
  }
  const removed = Object.create(null);
  for (let cookieIndex = 0; cookieIndex < cookies.length; cookieIndex++) {
    const cookie = cookies[cookieIndex];
    if (
      typeof cookie !== "string" ||
      cookie.length > 4096 ||
      /[\r\n]/.test(cookie)
    ) {
      throw new Error("Invalid deletion");
    }
    const parts = cookie.split(";").map((part) => part.trim()),
      first = parts.shift(),
      split = first.indexOf("=");
    const name = first.slice(0, split);
    if (
      split < 1 ||
      !/^__Host-bansho_rp(?:_[0-9]+|_[A-Za-z0-9_-]{8}_csrf)?$/.test(name) ||
      first.slice(split + 1) !== "" ||
      removed[name]
    ) {
      throw new Error("Invalid deletion");
    }
    const attrs = Object.create(null);
    for (let partIndex = 0; partIndex < parts.length; partIndex++) {
      const part = parts[partIndex];
      const at = part.indexOf("="),
        key = (at < 0 ? part : part.slice(0, at)).toLowerCase(),
        value = at < 0 ? "" : part.slice(at + 1);
      if (
        Object.prototype.hasOwnProperty.call(attrs, key) ||
        [
          "path",
          "secure",
          "httponly",
          "samesite",
          "max-age",
          "expires",
        ].indexOf(key) < 0
      ) {
        throw new Error("Invalid deletion attributes");
      }
      attrs[key] = value;
    }
    const expired =
      typeof attrs.expires === "string" &&
      Number.isFinite(Date.parse(attrs.expires)) &&
      Date.parse(attrs.expires) <= now;
    const deletes = Object.prototype.hasOwnProperty.call(attrs, "max-age")
      ? attrs["max-age"] === "0" || attrs["max-age"] === "-1"
      : expired;
    if (
      attrs.path !== "/" ||
      attrs.secure !== "" ||
      attrs.httponly !== "" ||
      String(attrs.samesite).toLowerCase() !== "lax" ||
      !deletes
    ) {
      throw new Error("RP cookie was not deleted");
    }
    removed[name] = true;
  }
  const current = input.filterCookies(currentCookie, true);
  if (currentCookie && !current) {
    throw new Error("Ambiguous RP cookies");
  }
  const currentFields = current ? current.split("; ") : [];
  for (let fieldIndex = 0; fieldIndex < currentFields.length; fieldIndex++) {
    const field = currentFields[fieldIndex];
    const name = field.slice(0, field.indexOf("="));
    if (!/_csrf$/.test(name) && !removed[name]) {
      throw new Error("RP cookie remains");
    }
  }
  return cookies;
}
function sessionCookies(text) {
  const filtered = input.filterCookies(text, true);
  return filtered
    .split("; ")
    .filter((field) => field && !/_csrf=/.test(field))
    .join("; ");
}
export default {
  sessionCookies,
  operations,
  operationCookie,
  prepared,
  observation,
  stateQuery,
  selectOperation,
  rpIdentity,
  deletionCookies,
};
