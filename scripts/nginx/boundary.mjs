import auth from "./auth.mjs";
import input from "./boundary-input.mjs";
import logout from "./logout-service.mjs";
const parseQuery = input.parseQuery,
  filterCookies = input.filterCookies,
  ownedCookie = input.ownedCookie;
function allowedPage(value, policy) {
  if (
    typeof value !== "string" ||
    value.length > 2048 ||
    /[\\#\s]/.test(value)
  ) {
    return false;
  }
  const separator = value.indexOf("?");
  const path = separator < 0 ? value : value.slice(0, separator);
  if (
    !/^\/(?:[A-Za-z0-9_~.-]+\/?)*$/.test(path) ||
    /(?:^|\/)\.{1,2}(?:\/|$)/.test(path)
  ) {
    return false;
  }
  const keys = policy[path];
  if (!Array.isArray(keys)) {
    return false;
  }
  try {
    const query = parseQuery(
      separator < 0 ? "" : value.slice(separator + 1),
      2048,
    );
    const names = Object.keys(query);
    for (let i = 0; i < names.length; i++) {
      if (keys.indexOf(names[i]) < 0 || query[names[i]].length > 256) {
        return false;
      }
    }
    return true;
  } catch (error) {
    void error;
    return false;
  }
}
function policy(r) {
  return JSON.parse(r.variables.bansho_pages);
}
function rpCookies(r) {
  return filterCookies(r.headersIn.Cookie, true);
}
function appCookies(r) {
  return filterCookies(r.headersIn.Cookie, false);
}
function callbackQuery(text, issuer) {
  const query = parseQuery(text, 8192),
    keys = Object.keys(query);
  for (let i = 0; i < keys.length; i++) {
    if (
      ["code", "state", "iss", "error", "error_description"].indexOf(keys[i]) <
      0
    ) {
      throw new Error("Unknown callback parameter");
    }
  }
  if (
    query.iss !== issuer ||
    typeof query.state !== "string" ||
    query.state.length < 1 ||
    query.state.length > 1024 ||
    Boolean(query.code) === Boolean(query.error)
  ) {
    throw new Error("Invalid callback");
  }
  if (query.code && !/^[A-Za-z0-9_-]{43}$/.test(query.code)) {
    throw new Error("Invalid callback code");
  }
  if (
    query.error &&
    (!/^[a-z_]{1,64}$/.test(query.error) ||
      (query.error_description || "").length > 512)
  ) {
    throw new Error("Invalid callback error");
  }
}
function header(reply, name) {
  const values = [];
  for (let i = 0; i < reply.rawHeadersOut.length; i++) {
    if (reply.rawHeadersOut[i][0].toLowerCase() === name) {
      values.push(reply.rawHeadersOut[i][1]);
    }
  }
  return values;
}
function relayCookies(r, reply) {
  const values = header(reply, "set-cookie");
  for (let i = 0; i < values.length; i++) {
    const split = values[i].indexOf("=");
    if (
      split < 1 ||
      !ownedCookie(values[i].slice(0, split)) ||
      /[\r\n]/.test(values[i]) ||
      !/;\s*Secure(?:;|$)/i.test(values[i]) ||
      !/;\s*HttpOnly(?:;|$)/i.test(values[i]) ||
      /;\s*Domain=/i.test(values[i]) ||
      !/;\s*Path=\/(?:;|$)/i.test(values[i])
    ) {
      throw new Error("Unexpected RP cookie");
    }
  }
  if (values.length) {
    r.headersOut["Set-Cookie"] = values;
  }
}
function candidateCookies(r, reply) {
  const validated = { headersOut: {} };
  relayCookies(validated, reply);
  const values = validated.headersOut["Set-Cookie"] || [],
    current = filterCookies(r.headersIn.Cookie, true),
    pairs = Object.create(null);
  const currentFields = current ? current.split("; ") : [];
  for (let fieldIndex = 0; fieldIndex < currentFields.length; fieldIndex++) {
    const field = currentFields[fieldIndex];
    const at = field.indexOf("=");
    pairs[field.slice(0, at)] = field.slice(at + 1);
  }
  let created = false;
  for (let cookieIndex = 0; cookieIndex < values.length; cookieIndex++) {
    const cookie = values[cookieIndex];
    const field = cookie.split(";", 1)[0],
      at = field.indexOf("="),
      name = field.slice(0, at),
      value = field.slice(at + 1);
    if (value) {
      pairs[name] = value;
      if (!/_csrf$/.test(name)) {
        created = true;
      }
    } else {
      delete pairs[name];
    }
  }
  if (!created) {
    throw new Error("Missing RP session");
  }
  return Object.keys(pairs)
    .map((name) => name + "=" + pairs[name])
    .join("; ");
}
function noStore(r) {
  r.headersOut["Cache-Control"] = "no-store";
  r.headersOut["Referrer-Policy"] = "no-referrer";
}
async function start(r) {
  noStore(r);
  try {
    if (r.method !== "GET") {
      r.headersOut.Allow = "GET";
      r.return(405);
      return;
    }
    if (r.variables.request_uri.indexOf("/oauth2/start?") !== 0) {
      r.return(400);
      return;
    }
    const query = parseQuery(r.variables.args || "", 4096);
    if (Object.keys(query).length !== 1 || !allowedPage(query.rd, policy(r))) {
      r.return(400);
      return;
    }
    if (
      r.variables.bansho_logout_enabled === "1" &&
      !(await logout.guard(r, Date.now()))
    ) {
      r.return(409);
      return;
    }
    const reply = await r.subrequest("/_bansho_rp_start", {
      method: "GET",
      args: "rd=" + encodeURIComponent(query.rd),
      body: "",
    });
    const locations = header(reply, "location");
    if (
      reply.status !== 302 ||
      locations.length !== 1 ||
      locations[0].indexOf(r.variables.bansho_issuer + "/oidc/authorize?") !==
        0 ||
      /[\r\n]/.test(locations[0])
    ) {
      r.return(503);
      return;
    }
    relayCookies(r, reply);
    r.headersOut.Location = locations[0];
    r.return(302, r.headersOut.Location);
  } catch (error) {
    void error;
    r.return(503);
  }
}
async function callback(r) {
  noStore(r);
  if (r.method !== "GET") {
    r.headersOut.Allow = "GET";
    r.return(405);
    return;
  }
  try {
    if (r.variables.request_uri.indexOf("/oauth2/callback?") !== 0) {
      throw new Error("Invalid callback path");
    }
    callbackQuery(r.variables.args || "", r.variables.bansho_issuer);
  } catch (error) {
    void error;
    r.return(400);
    return;
  }
  try {
    if (
      r.variables.bansho_logout_enabled === "1" &&
      !(await logout.guard(r, Date.now()))
    ) {
      r.return(409);
      return;
    }
    const reply = await r.subrequest("/_bansho_rp_callback", {
      method: "GET",
      args: r.variables.args,
      body: "",
    });
    if (reply.status === 302) {
      const locations = header(reply, "location");
      if (locations.length !== 1 || !allowedPage(locations[0], policy(r))) {
        r.return(400);
        return;
      }
      if (r.variables.bansho_logout_enabled === "1") {
        r.variables.bansho_candidate_cookie = candidateCookies(r, reply);
        const checked = await auth.checkCandidate(r);
        if (checked !== 204) {
          r.return(checked === 401 || checked === 403 ? checked : 503);
          return;
        }
      }
      relayCookies(r, reply);
      r.headersOut.Location = locations[0];
      r.return(302, r.headersOut.Location);
    } else {
      // 標準RPの例外本文やclaimsを反射せず、HTTP失敗だけを保つ。
      r.return(reply.status === 403 ? 403 : reply.status === 400 ? 400 : 503);
    }
  } catch (error) {
    void error;
    r.return(503);
  }
}
function login(r) {
  noStore(r);
  if (
    r.method === "GET" &&
    r.headersIn["Sec-Fetch-Mode"] === "navigate" &&
    r.headersIn["Sec-Fetch-Dest"] === "document" &&
    allowedPage(r.variables.request_uri, policy(r))
  ) {
    r.headersOut.Location =
      "/oauth2/start?rd=" + encodeURIComponent(r.variables.request_uri);
    r.return(302, r.headersOut.Location);
  } else {
    r.return(401);
  }
}
export default {
  start,
  callback,
  login,
  rpCookies,
  appCookies,
  parseQuery,
  allowedPage,
  filterCookies,
  callbackQuery,
};
