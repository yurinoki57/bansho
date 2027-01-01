function hasControl(text) {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 32 || code === 127) {
      return true;
    }
  }
  return false;
}
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { isIP } from "node:net";
import { fileURLToPath } from "node:url";
import { requirePrivatePath } from "../cloudflare/config.mjs";
import {
  readRpConfig,
  readPrivateFile,
  parseJson,
} from "../oidc/rp-config.mjs";
const keys = [
  "version",
  "rpSettingsFile",
  "resourceCertificateFile",
  "resourceKeyFile",
  "bridgeCertificateFile",
  "bridgeKeyFile",
  "opCaFile",
  "resourceBind",
  "upstreamOrigin",
  "upstreamCaFile",
  "pages",
  "applicationHeaders",
  "accessClientIdFile",
  "accessClientSecretFile",
];
const forbidden =
  /^(?:authorization|cookie|host|connection|content-length|transfer-encoding|x-auth.*|x-forwarded.*|x-real-ip|cf-.*|proxy-.*)$/i;
function origin(text, httpsOnly) {
  const url = new URL(text);
  if (
    url.origin !== text ||
    /[;$\s'"\\{}]/u.test(text) ||
    (url.protocol !== "https:" &&
      (httpsOnly ||
        url.protocol !== "http:" ||
        !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)))
  ) {
    throw new Error("Invalid fixed upstream");
  }
  return url;
}
function validateNginxConfig(value) {
  const expectedKeys = [
    ...(value?.version === 2 ? [...keys, "resourceListenPort"] : keys),
    ...(value && Object.hasOwn(value, "logoutEnabled")
      ? ["logoutEnabled"]
      : []),
  ];
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== expectedKeys.length ||
    !expectedKeys.every((key) => Object.hasOwn(value, key)) ||
    ![1, 2].includes(value.version) ||
    (Object.hasOwn(value, "logoutEnabled") &&
      typeof value.logoutEnabled !== "boolean") ||
    (value.version === 1
      ? !["127.0.0.1", "0.0.0.0"].includes(value.resourceBind)
      : typeof value.resourceBind !== "string" ||
        isIP(value.resourceBind) !== 4 ||
        Number(value.resourceBind.split(".")[0]) >= 224 ||
        !Number.isInteger(value.resourceListenPort) ||
        value.resourceListenPort < 1 ||
        value.resourceListenPort > 65535)
  ) {
    throw new Error("Invalid nginx configuration");
  }
  for (const key of keys.filter((key) => key.endsWith("File"))) {
    if (
      typeof value[key] !== "string" ||
      !isAbsolute(value[key]) ||
      hasControl(value[key])
    ) {
      throw new Error("Invalid private file");
    }
  }
  origin(value.upstreamOrigin, false);
  if (
    !value.pages ||
    typeof value.pages !== "object" ||
    Array.isArray(value.pages) ||
    Object.keys(value.pages).length < 1 ||
    Object.keys(value.pages).length > 64
  ) {
    throw new Error("Invalid page policy");
  }
  for (const [path, names] of Object.entries(value.pages)) {
    if (
      !/^\/(?:[A-Za-z0-9_~.-]+\/?)*$/u.test(path) ||
      /(?:^|\/)\.{1,2}(?:\/|$)/u.test(path) ||
      path.startsWith("/oauth2") ||
      path.startsWith("/_bansho") ||
      (value.logoutEnabled === true && path.startsWith("/bansho")) ||
      !Array.isArray(names) ||
      names.length > 16 ||
      new Set(names).size !== names.length ||
      !names.every(
        (name) =>
          typeof name === "string" &&
          /^[A-Za-z][A-Za-z0-9_-]{0,31}$/u.test(name) &&
          !/^(?:code|state|token|password|secret|authorization)$/iu.test(name),
      )
    ) {
      throw new Error("Invalid page entry");
    }
  }
  if (
    !Array.isArray(value.applicationHeaders) ||
    value.applicationHeaders.length > 32 ||
    new Set(value.applicationHeaders.map((name) => String(name).toLowerCase()))
      .size !== value.applicationHeaders.length ||
    !value.applicationHeaders.every(
      (name) =>
        typeof name === "string" &&
        /^[A-Za-z][A-Za-z0-9-]{0,63}$/u.test(name) &&
        !forbidden.test(name),
    )
  ) {
    throw new Error("Invalid application header policy");
  }
  return value;
}
async function readNginxConfig(path) {
  const settings = validateNginxConfig(parseJson(await readPrivateFile(path)));
  const rp = await readRpConfig(settings.rpSettingsFile);
  if (rp.mode !== "bridge") {
    throw new Error("nginx requires the fixed TLS bridge");
  }
  for (const key of keys.filter(
    (key) => key.endsWith("File") && key !== "rpSettingsFile",
  )) {
    await readPrivateFile(settings[key]);
  }
  const accessId = (
    await readPrivateFile(settings.accessClientIdFile, 512)
  ).toString("utf8");
  const accessSecret = (
    await readPrivateFile(settings.accessClientSecretFile, 512)
  ).toString("utf8");
  if (
    !/^[A-Za-z0-9_.-]{1,256}$/u.test(accessId) ||
    !/^[A-Za-z0-9_-]{32,256}$/u.test(accessSecret)
  ) {
    throw new Error("Invalid Access service credentials");
  }
  return { settings, rp, accessId, accessSecret };
}
// nginxの引用内でも変数展開を無効化する。秘密値・パスは構文として扱わない。
function quote(value) {
  return (
    '"' +
    String(value)
      .replaceAll("\\", "\\\\")
      .replaceAll('"', '\\"')
      .replaceAll("$", "\\$") +
    '"'
  );
}
function renderNginxConfig(c, directory) {
  const { settings: s, rp } = c;
  const resource = origin(rp.resourceOrigin, true),
    issuer = origin(rp.issuer, true),
    bridge = origin(rp.bridgeOrigin, true),
    app = origin(s.upstreamOrigin, false);
  const path = (name) => quote(join(directory, name));
  const transport = `proxy_connect_timeout 5s; proxy_send_timeout 5s; proxy_read_timeout 5s;
proxy_next_upstream off; proxy_cache off; proxy_cache_use_stale off;
proxy_http_version 1.1; proxy_set_header Connection "";
proxy_buffer_size 16k; proxy_buffers 4 16k;`;
  const privacy = `proxy_hide_header X-Auth-Request-Access-Token; proxy_hide_header X-Auth-Request-User;
proxy_hide_header X-Auth-Request-Email; proxy_hide_header Authorization;`;
  const rpLocations = [
    ["auth", false],
    ["start", true],
    ["callback", true],
  ]
    .map(
      ([name, query]) => `location = /_bansho_rp_${name} {
internal; proxy_pass_request_headers off; proxy_pass_request_body off;
proxy_set_header Content-Length "";
proxy_set_header Host ${quote(resource.host)};
proxy_set_header X-Forwarded-Host ${quote(resource.host)};
proxy_set_header X-Forwarded-Proto https;
proxy_set_header Cookie $bansho_rp_cookie;
proxy_pass http://127.0.0.1:${rp.listenPort}/oauth2/${name}${query ? "$is_args$args" : "?"};
${transport}
}`,
    )
    .join("\n");
  const endpointMethods = [
    ["/.well-known/openid-configuration", "GET"],
    ["/oidc/jwks", "GET"],
    ["/oidc/token", "POST"],
    ["/oidc/userinfo", "GET"],
    ["/oidc/introspect", "POST"],
  ];
  if (s.logoutEnabled === true) {
    endpointMethods.push(
      ["/oidc/logout/requests", "POST"],
      ["/oidc/logout/status", "POST"],
      ["/oidc/logout/complete", "POST"],
    );
  }
  const isLogout = (endpoint) => endpoint.indexOf("/oidc/logout/") === 0;
  const redirects = Array.from(
    { length: 100 },
    (_value, index) => index + 300,
  ).join(" ");
  const bridgeLocations = endpointMethods
    .map(
      ([endpoint, method]) => `location = ${endpoint} {
if ($request_method != ${method}) { return 405; }
if ($is_args != "") { return 400; }
${endpoint === "/oidc/token" || endpoint === "/oidc/introspect" || isLogout(endpoint) ? "if ($bansho_basic = 0) { return 401; }" : ""}
proxy_pass_request_headers off;
proxy_set_header Host ${quote(issuer.host)};
proxy_set_header Accept application/json;
${endpoint === "/oidc/token" || endpoint === "/oidc/introspect" || isLogout(endpoint) ? (isLogout(endpoint) ? "proxy_set_header Content-Type application/json;" : "proxy_set_header Content-Type application/x-www-form-urlencoded;") : ""}
${endpoint === "/oidc/userinfo" || endpoint === "/oidc/token" || endpoint === "/oidc/introspect" || isLogout(endpoint) ? "proxy_set_header Authorization $http_authorization;" : ""}
${method === "GET" ? 'proxy_pass_request_body off; proxy_set_header Content-Length "";' : ""}
include ${path("access-headers.conf")};
proxy_ssl_server_name on; proxy_ssl_name ${quote(issuer.hostname)};
proxy_ssl_trusted_certificate ${quote(s.opCaFile)}; proxy_ssl_verify on; proxy_ssl_verify_depth 4;
proxy_intercept_errors on; error_page ${redirects} =503 @bridge_unavailable;
proxy_hide_header Set-Cookie; proxy_hide_header Location;
proxy_pass ${rp.issuer}${endpoint};
${transport}
${privacy}
}`,
    )
    .join("\n");
  const logoutLocations =
    s.logoutEnabled === true
      ? `
location = /bansho/logout/assets/admin.js { alias ${quote(join(directory, "admin.js"))}; default_type application/javascript; add_header Cache-Control "no-cache"; add_header X-Content-Type-Options nosniff; }
location = /bansho/logout/assets/admin.css { alias ${quote(join(directory, "admin.css"))}; default_type text/css; add_header Cache-Control "no-cache"; add_header X-Content-Type-Options nosniff; }
location = /bansho/logout { js_content logout.start; }
location = /bansho/logout/callback { js_content logout.callback; }
location = /bansho/logout/result { js_content logout.completed; }
location = /bansho/logout/cancel { js_content logout.cancelled; }
location = /bansho/logout/continue { client_max_body_size 8k; js_content logout.resume; }
location ^~ /bansho/logout/ { return 404; }
location = /_bansho_rp_candidate_auth {
internal; proxy_pass_request_headers off; proxy_pass_request_body off;
proxy_set_header Content-Length ""; proxy_set_header Host ${quote(resource.host)};
proxy_set_header X-Forwarded-Host ${quote(resource.host)}; proxy_set_header X-Forwarded-Proto https;
proxy_set_header Cookie $bansho_candidate_cookie;
proxy_pass http://127.0.0.1:${rp.listenPort}/oauth2/auth?;
${transport}
}
location = /_bansho_rp_signout {
internal; proxy_pass_request_headers off; proxy_pass_request_body off;
proxy_set_header Content-Length ""; proxy_set_header Host ${quote(resource.host)};
proxy_set_header X-Forwarded-Host ${quote(resource.host)}; proxy_set_header X-Forwarded-Proto https;
proxy_set_header Cookie $bansho_rp_cookie;
proxy_pass http://127.0.0.1:${rp.listenPort}/oauth2/sign_out$is_args$args;
${transport}
}
${["requests", "status", "complete"]
  .map(
    (name) => `location = /_bansho_logout_${name} {
internal; js_header_filter auth.beginResponse; js_body_filter auth.limitResponse buffer_type=buffer;
proxy_pass_request_headers off; proxy_set_header Host ${quote(bridge.host)};
proxy_set_header Content-Type application/json; include ${path("introspection-auth.conf")};
proxy_ssl_server_name on; proxy_ssl_name ${quote(bridge.hostname)};
proxy_ssl_trusted_certificate ${quote(rp.providerCaFile)}; proxy_ssl_verify on; proxy_ssl_verify_depth 4;
proxy_pass ${rp.bridgeOrigin}/oidc/logout/${name}?;
${transport}
}`,
  )
  .join("\n")}
`
      : "";
  return `# httpコンテキストへinclude。load_moduleは既存構成の同一版njsを用いる。
js_engine njs;
js_path ${quote(directory)};
js_import auth from ${path("auth.mjs")};
js_import boundary from ${path("boundary.mjs")};
${s.logoutEnabled === true ? `js_import logout from ${path("logout-transport.mjs")};` : ""}
js_var $bansho_candidate_cookie "";
js_set $bansho_rp_cookie boundary.rpCookies;
js_set $bansho_app_cookie boundary.appCookies;
js_var $bansho_response_bytes 0;
subrequest_output_buffer_size 16k;
map $http_authorization $bansho_basic { default 0; "~^Basic [A-Za-z0-9+/]+={0,2}$" 1; }
server {
listen ${s.resourceBind}:${s.resourceListenPort || resource.port || "443"} ssl;
server_name ${resource.hostname};
ssl_certificate ${quote(s.resourceCertificateFile)}; ssl_certificate_key ${quote(s.resourceKeyFile)};
ssl_protocols TLSv1.2 TLSv1.3;
access_log off; error_log /dev/null;
if ($http_host != ${quote(resource.host)}) { return 421; }
set $bansho_client_id ${quote(rp.clientId)}; set $bansho_audience ${quote(rp.resourceAudience)};
set $bansho_logout_enabled ${s.logoutEnabled === true ? "1" : "0"}; set $bansho_resource_origin ${quote(rp.resourceOrigin)};
set $bansho_issuer ${quote(rp.issuer)}; set $bansho_pages ${quote(JSON.stringify(s.pages))};
location = /oauth2/start { js_content boundary.start; }
location = /oauth2/callback { js_content boundary.callback; }
location ^~ /oauth2/ { return 404; }
location = /_bansho_check { internal; js_content auth.verify; }
${rpLocations}
${logoutLocations}
location = /_bansho_introspect {
internal; js_header_filter auth.beginResponse; js_body_filter auth.limitResponse buffer_type=buffer;
proxy_pass_request_headers off;
proxy_set_header Host ${quote(bridge.host)};
proxy_set_header Content-Type application/x-www-form-urlencoded;
include ${path("introspection-auth.conf")};
proxy_ssl_server_name on; proxy_ssl_name ${quote(bridge.hostname)};
proxy_ssl_trusted_certificate ${quote(rp.providerCaFile)}; proxy_ssl_verify on; proxy_ssl_verify_depth 4;
proxy_pass ${rp.bridgeOrigin}/oidc/introspect?;
${transport}
}
location @bansho_login { js_content boundary.login; }
location @bansho_unavailable { return 503; }
location / {
auth_request /_bansho_check;
error_page 401 = @bansho_login; error_page 500 =503 @bansho_unavailable;
proxy_intercept_errors off;
proxy_pass_request_headers off;
proxy_set_header Host ${quote(app.host)};
proxy_set_header Cookie $bansho_app_cookie;
${s.applicationHeaders.map((name) => "proxy_set_header " + name + " $http_" + name.toLowerCase().replaceAll("-", "_") + ";").join("\n")}
${app.protocol === "https:" ? `proxy_ssl_server_name on; proxy_ssl_name ${quote(app.hostname)}; proxy_ssl_trusted_certificate ${quote(s.upstreamCaFile)}; proxy_ssl_verify on; proxy_ssl_verify_depth 4;` : ""}
proxy_pass ${s.upstreamOrigin};
${transport}
${privacy}
}
}
server {
listen 127.0.0.1:${bridge.port} ssl default_server;
listen [::1]:${bridge.port} ssl default_server;
server_name ${bridge.hostname};
ssl_certificate ${quote(s.bridgeCertificateFile)}; ssl_certificate_key ${quote(s.bridgeKeyFile)};
ssl_protocols TLSv1.2 TLSv1.3;
access_log off; error_log /dev/null;
client_max_body_size 16k;
if ($http_host != ${quote(bridge.host)}) { return 421; }
${bridgeLocations}
location @bridge_unavailable { return 503; }
location / { return 404; }
}
`;
}
async function prepareNginx(c, directory) {
  if (!isAbsolute(directory) || hasControl(directory)) {
    throw new Error("Invalid output directory");
  }
  await requirePrivatePath(
    directory,
    fileURLToPath(new URL("../../", import.meta.url)),
  );
  await mkdir(directory, { mode: 0o700 });
  const clientSecret = (
    await readPrivateFile(c.rp.clientSecretFile, 128)
  ).toString("utf8");
  await writeFile(
    join(directory, "access-headers.conf"),
    "proxy_set_header CF-Access-Client-Id " +
      quote(c.accessId) +
      ";\nproxy_set_header CF-Access-Client-Secret " +
      quote(c.accessSecret) +
      ";\n",
    { mode: 0o600 },
  );
  await writeFile(
    join(directory, "introspection-auth.conf"),
    "proxy_set_header Authorization " +
      quote(
        "Basic " +
          Buffer.from(c.rp.clientId + ":" + clientSecret).toString("base64"),
      ) +
      ";\n",
    { mode: 0o600 },
  );
  for (const name of [
    "auth.mjs",
    "boundary.mjs",
    "boundary-input.mjs",
    "logout-protocol.mjs",
    "logout-service.mjs",
    "logout-transport.mjs",
    "logout-page.mjs",
  ]) {
    await copyFile(
      new URL("./" + name, import.meta.url),
      join(directory, name),
    );
  }
  if (c.settings.logoutEnabled === true) {
    for (const name of ["admin.js", "admin.css"]) {
      await copyFile(
        new URL("../../frontend/dist/assets/" + name, import.meta.url),
        join(directory, name),
      );
    }
  }
  await writeFile(
    join(directory, "http.conf"),
    renderNginxConfig(c, directory),
    { mode: 0o600 },
  );
}
export {
  validateNginxConfig,
  readNginxConfig,
  renderNginxConfig,
  prepareNginx,
};
