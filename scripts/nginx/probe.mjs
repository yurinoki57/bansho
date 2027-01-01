import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const image =
  "nginx@sha256:84f7876d21d154885f99554d7ae325d8c2213f9169726ea7ab60642f2573a787";
const docker = (...args) =>
  execFileSync("docker", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
// イメージ取得・ホスト設定変更は行わない。固定済み公式イメージがある環境だけで起動する。
docker("image", "inspect", image);
const directory = mkdtempSync("/private/tmp/bansho-nginx-probe-");
let container;
let count = 0;
try {
  const data = {
    token: randomBytes(32).toString("base64url"),
    subject: randomUUID(),
    basic:
      "Basic " +
      Buffer.from(
        "probe-client:" + randomBytes(32).toString("base64url"),
      ).toString("base64"),
  };
  writeFileSync(join(directory, "identity.json"), JSON.stringify(data), {
    mode: 0o600,
  });
  copyFileSync(
    fileURLToPath(new URL("./auth.mjs", import.meta.url)),
    join(directory, "auth.mjs"),
  );
  copyFileSync(
    fileURLToPath(new URL("./probe-fixture.mjs", import.meta.url)),
    join(directory, "fixture.mjs"),
  );
  // この設定は固定応答の検証専用。実配備用の設定や資格情報を受け取らない。
  writeFileSync(
    join(directory, "nginx.conf"),
    `
load_module /usr/lib/nginx/modules/ngx_http_js_module.so;
worker_processes 1;
pid /tmp/nginx.pid;
error_log /dev/null;
events { worker_connections 64; }
http {
  access_log off;
  client_body_temp_path /tmp/client;
  proxy_temp_path /tmp/proxy;
  fastcgi_temp_path /tmp/fastcgi;
  uwsgi_temp_path /tmp/uwsgi;
  scgi_temp_path /tmp/scgi;
  js_engine njs;
  js_import auth from /probe/auth.mjs;
  js_import fixture from /probe/fixture.mjs;
  subrequest_output_buffer_size 16k;
  js_var $bansho_response_bytes 0;
  server {
    listen 8080;
    set $bansho_client_id probe-client;
    set $bansho_audience probe-resource;
    location = /_probe_version { js_content fixture.version; }
    location = /_bansho_check { internal; js_content auth.verify; }
    location = /_bansho_rp_auth {
      internal;
      proxy_pass_request_headers off;
      proxy_set_header X-Probe-Case $http_x_probe_case;
      proxy_pass_request_body off;
      proxy_set_header Content-Length "";
      proxy_pass http://127.0.0.1:8081/auth;
    }
    location = /_bansho_introspect {
      internal;
      js_header_filter auth.beginResponse;
      js_body_filter auth.limitResponse buffer_type=buffer;
      proxy_pass_request_headers off;
      proxy_set_header X-Probe-Case $http_x_probe_case;
      proxy_set_header Authorization "${data.basic}";
      proxy_set_header Content-Type application/x-www-form-urlencoded;
      proxy_connect_timeout 5s;
      proxy_send_timeout 5s;
      proxy_read_timeout 5s;
      proxy_next_upstream off;
      proxy_buffer_size 16k;
      proxy_buffers 4 16k;
      proxy_pass http://127.0.0.1:8082/introspect;
    }
    location @unavailable { return 503; }
    location / {
      auth_request /_bansho_check;
      error_page 500 =503 @unavailable;
      proxy_intercept_errors off;
      proxy_pass_request_headers off;
      proxy_set_header X-Probe-Case $http_x_probe_case;
      proxy_pass http://127.0.0.1:8083;
    }
  }
  server { listen 127.0.0.1:8081; location / { js_content fixture.rp; } }
  server { listen 127.0.0.1:8082; location / { js_content fixture.op; } }
  server { listen 127.0.0.1:8083; location / { js_content fixture.app; } }
}
`,
    { mode: 0o600 },
  );
  container = docker(
    "run",
    "-d",
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--user",
    `${process.getuid()}:${process.getgid()}`,
    "--tmpfs",
    "/tmp:rw,noexec,nosuid,size=16m,mode=1777",
    "-p",
    "127.0.0.1::8080",
    "--mount",
    `type=bind,src=${directory},dst=/probe,readonly`,
    "--entrypoint",
    "nginx",
    image,
    "-c",
    "/probe/nginx.conf",
    "-g",
    "daemon off;",
  );
  const port = docker("port", container, "8080/tcp").split(":").at(-1);
  const origin = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      const response = await fetch(origin, {
        signal: AbortSignal.timeout(500),
      });
      if (response.status === 200) {
        ready = true;
        break;
      }
    } catch {
      /* 起動待ちだけ再確認 */
    }
    await setTimeout(100);
  }
  assert.equal(ready, true, "nginx/njs startup failed");
  assert.equal(await (await fetch(origin + "/_probe_version")).text(), "1.0.2");
  for (const [mode, expected] of [
    ["valid", 200],
    ["rp401", 401],
    ["rp403", 403],
    ["rp204", 503],
    ["token-duplicate", 503],
    ["inactive", 401],
    ["expired", 401],
    ["wrong-client", 403],
    ["wrong-sub", 403],
    ["wrong-aud", 403],
    ["wrong-scope", 403],
    ["bad-type", 503],
    ["duplicate-json", 503],
    ["malformed-json", 503],
    ["bad-utf8", 503],
    ["oversized", 503],
    ["transport-limit", 503],
    ["html", 503],
    ["redirect", 503],
    ["op503", 503],
    ["timeout", 503],
    ["app401", 401],
    ["app500", 500],
  ]) {
    const response = await fetch(origin + "/protected?original=not-forwarded", {
      method: "POST",
      body: "original-update-body",
      headers: {
        "X-Probe-Case": mode,
        "X-Auth-Request-User": "forged",
        "X-Auth-Request-Access-Token": "forged",
        Authorization: "Bearer forged",
        Cookie: "fake=untrusted",
        "CF-Access-Client-Secret": "forged",
      },
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
    });
    assert.equal(response.status, expected, mode);
    if (mode === "valid") {
      assert.deepEqual(await response.json(), {
        method: "POST",
        body: "original-update-body",
        clean: true,
      });
    }
    if (mode === "app401" || mode === "app500") {
      assert.equal(await response.text(), mode);
    }
    count++;
  }
  for (const path of [
    "/_bansho_check",
    "/_bansho_rp_auth",
    "/_bansho_introspect",
  ]) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 404, "internal path exposed");
    count++;
  }
  // 最初の成功をキャッシュしていないことを同じnginxプロセスで確認する。
  assert.equal(
    (await fetch(origin, { headers: { "X-Probe-Case": "inactive" } })).status,
    401,
  );
  count++;
  console.log(
    JSON.stringify({
      nginx: "1.31.9",
      njs: "1.0.2",
      engine: "njs",
      cases: count,
      result: "passed",
      scope: "fixed RP/OP replies; no real Bansho/RP/browser/TLS/deployment",
    }),
  );
} finally {
  try {
    if (container) {
      docker("rm", "-f", container);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
