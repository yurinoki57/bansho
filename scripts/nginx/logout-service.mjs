import auth from "./auth.mjs";
import protocol from "./logout-protocol.mjs";
import input from "./boundary-input.mjs";

const INTERNAL = {
  requests: "/_bansho_logout_requests",
  status: "/_bansho_logout_status",
  complete: "/_bansho_logout_complete",
};
/** njsの内部subrequestだけでOP補助APIを呼ぶ。client認証は固定locationへ閉じ、入力のヘッダーやURLを転送しない。 */
async function call(r, name, body) {
  const path = INTERNAL[name];
  if (!path) {
    throw new Error("Unknown operation");
  }
  const reply = await r.subrequest(path, {
    method: "POST",
    args: "",
    body: JSON.stringify(body),
  });
  if (
    reply.status !== 200 ||
    typeof reply.headersOut["Content-Type"] !== "string" ||
    !/^application\/json(?:;\s*charset=utf-8)?$/i.test(
      reply.headersOut["Content-Type"],
    )
  ) {
    throw new Error("OP logout unavailable");
  }
  return auth.strictJson(reply.responseBuffer);
}
async function current(r) {
  return protocol.rpIdentity(
    await r.subrequest("/_bansho_rp_auth", {
      method: "GET",
      args: "",
      body: "",
    }),
  );
}
async function status(r, operation, identity) {
  const body = {
    operationId: operation.operationId,
    browserProof: operation.browserProof,
    state: operation.state,
  };
  if (identity) {
    body.accessToken = identity.accessToken;
  }
  return protocol.observation(await call(r, "status", body));
}
/** OP終了後にRP終了が未確認のブラウザーだけ新規start/callbackを止める。確認画面を開いただけでは停止しない。 */
async function guard(r, now) {
  const operations = protocol.operations(r.headersIn.Cookie);
  for (let index = 0; index < operations.length; index++) {
    const operation = operations[index];
    const observed = await status(r, operation);
    if (observed.status === "ended" && now < observed.expiresAt) {
      return false;
    }
  }
  return true;
}
/** 現在のRP認証をOPの元対象へ束縛する。準備応答を失った場合に再送する処理は持たない。 */
async function prepare(r, now, receivedAt) {
  if (receivedAt === undefined) {
    receivedAt = function () {
      return now;
    };
  }
  const operations = protocol.operations(r.headersIn.Cookie);
  if (operations.length >= 8) {
    return { kind: "limit" };
  }
  if (!(await guard(r, now))) {
    return { kind: "pending" };
  }
  const identity = await current(r);
  if (!identity) {
    return { kind: "absent" };
  }
  const result = protocol.prepared(
    await call(r, "requests", { accessToken: identity.accessToken }),
    r.variables.bansho_issuer,
    r.variables.bansho_resource_origin,
    r.variables.bansho_client_id,
    receivedAt(),
  );
  return {
    kind: "prepared",
    next: result.next,
    cookie: protocol.operationCookie({
      operationId: result.operationId,
      browserProof: result.browserProof,
      state: result.state,
      csrfToken: Buffer.from(
        globalThis.crypto.getRandomValues(new Uint8Array(32)),
      ).toString("base64url"),
    }),
  };
}
async function target(r, state) {
  const operation = protocol.selectOperation(r.headersIn.Cookie, state);
  const identity = await current(r);
  const observed = await status(r, operation, identity);
  return { operation, identity, observed };
}
/** 元のOP対象の終了とRP対象一致を確認してからだけ標準sign_outを呼ぶ。別対象と未終了には削除Cookieを一件も返さない。 */
async function signout(r, state, now) {
  const found = await target(r, state);
  if (now >= found.observed.expiresAt) {
    return { kind: "expired" };
  }
  if (!found.observed.targetMatches) {
    return { kind: "changed" };
  }
  if (
    found.observed.status === "prepared" ||
    found.observed.status === "cancelled"
  ) {
    return { kind: "not-ended" };
  }
  const destination = "/bansho/logout/result?state=" + state;
  const reply = await r.subrequest("/_bansho_rp_signout", {
    method: "GET",
    args: "rd=" + encodeURIComponent(destination),
    body: "",
  });
  const cookies = protocol.deletionCookies(
    reply,
    destination,
    input.filterCookies(r.headersIn.Cookie, true),
    now,
  );
  // Cookie削除応答を返す段階ではRPの終了を断定しない。次の独立した要求でobserveする。
  return { kind: "signout", destination, cookies };
}
/** 削除応答後の独立した要求でCookie欠落・RP未認証・OP終了をすべて確認し、同じ操作の完了だけを記録する。 */
async function observe(r, state, now) {
  const found = await target(r, state);
  if (now >= found.observed.expiresAt) {
    return { kind: "expired" };
  }
  if (!found.observed.targetMatches) {
    return { kind: "changed" };
  }
  if (
    found.observed.status === "prepared" ||
    found.observed.status === "cancelled"
  ) {
    return { kind: "not-ended" };
  }
  if (found.identity || protocol.sessionCookies(r.headersIn.Cookie) !== "") {
    return { kind: "partial" };
  }
  const result = await call(r, "complete", {
    operationId: found.operation.operationId,
    browserProof: found.operation.browserProof,
    state: found.operation.state,
  });
  if (
    !result ||
    typeof result !== "object" ||
    Array.isArray(result) ||
    Object.keys(result).length !== 1 ||
    result.kind !== "complete"
  ) {
    throw new Error("Logout completion unavailable");
  }
  return {
    kind: "complete",
    cookie: protocol.operationCookie(found.operation, true),
  };
}
// 戻り値はHTTP Adapter専用。操作証明・内部token・OPの生応答をHTML/JSONやログへ展開しない。
async function cancelled(r, state) {
  const found = await target(r, state);
  if (found.observed.status !== "cancelled") {
    return { kind: "not-cancelled" };
  }
  return {
    kind: "cancelled",
    cookie: protocol.operationCookie(found.operation, true),
  };
}
export default { prepare, signout, observe, guard, cancelled };
