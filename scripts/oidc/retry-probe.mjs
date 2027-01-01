import { URLSearchParams } from "node:url";
import https from "node:https";
import http from "node:http";
import {
  mkdtemp,
  writeFile,
  readFile,
  chmod,
  rm,
  lstat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, isAbsolute } from "node:path";
import { randomBytes, createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
async function main() {
  const cleanup = {};
  try {
    const args = process.argv.slice(2);
    if (args.length !== 2 || args[0] !== "--binary" || !isAbsolute(args[1])) {
      throw new Error(
        "Usage: npm run test:oidc-rp-retry -- --binary /absolute/path/to/oauth2-proxy",
      );
    }
    const binary = args[1],
      lock = JSON.parse(
        await readFile(
          new URL("./oauth2-proxy.lock.json", import.meta.url),
          "utf8",
        ),
      ),
      artifact = lock.artifacts[process.platform + "-" + process.arch];
    if (!artifact) {
      throw new Error("Unsupported probe platform");
    }
    const executable = await lstat(binary);
    if (
      !executable.isFile() ||
      executable.size > 67108864 ||
      (executable.mode & 0o022) !== 0
    ) {
      throw new Error("Invalid probe binary");
    }
    assert.equal(
      createHash("sha256")
        .update(await readFile(binary))
        .digest("hex"),
      artifact.executableSha256,
    );
    const directory = await mkdtemp(join(tmpdir(), "bansho-108-retry-"));
    cleanup.directory = directory;
    await chmod(directory, 0o700);
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        join(directory, "key.pem"),
        "-out",
        join(directory, "cert.pem"),
        "-days",
        "1",
        "-subj",
        "/CN=localhost",
        "-addext",
        "subjectAltName=DNS:localhost,IP:127.0.0.1",
      ],
      { stdio: "ignore" },
    );
    await chmod(join(directory, "key.pem"), 0o600);
    const ca = await readFile(join(directory, "cert.pem"));
    await writeFile(
      join(directory, "client-secret"),
      randomBytes(32).toString("base64url"),
      { mode: 0o600 },
    );
    await writeFile(
      join(directory, "cookie-secret"),
      randomBytes(32).toString("base64url"),
      { mode: 0o600 },
    );
    const reservation = http.createServer();
    cleanup.reservation = reservation;
    await new Promise((r) => reservation.listen(0, "127.0.0.1", r));
    const rpPort = reservation.address().port;
    await new Promise((r) => reservation.close(r));
    let issuer,
      resource,
      child,
      mode = "direct",
      seen = [],
      seenCodes = [],
      forwarded = 0;
    const server = https.createServer(
      { key: await readFile(join(directory, "key.pem")), cert: ca },
      async (req, res) => {
        try {
          const url = new URL(req.url, issuer);
          if (url.pathname.startsWith("/oauth2/")) {
            const upstream = http.request(
              {
                host: "127.0.0.1",
                port: rpPort,
                path: req.url,
                method: req.method,
                headers: {
                  ...req.headers,
                  host: new URL(resource).host,
                  "x-forwarded-proto": "https",
                  "x-forwarded-host": new URL(resource).host,
                },
              },
              (reply) => {
                res.writeHead(reply.statusCode, reply.headers);
                reply.pipe(res);
              },
            );
            upstream.on("error", () => {
              res.writeHead(503);
              res.end();
            });
            req.pipe(upstream);
            return;
          }
          if (url.pathname === "/.well-known/openid-configuration") {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                issuer,
                authorization_endpoint: issuer + "/oidc/authorize",
                token_endpoint: issuer + "/oidc/token",
                jwks_uri: issuer + "/oidc/jwks",
                userinfo_endpoint: issuer + "/oidc/userinfo",
                response_types_supported: ["code"],
                subject_types_supported: ["public"],
                id_token_signing_alg_values_supported: ["RS256"],
                token_endpoint_auth_methods_supported: ["client_secret_basic"],
              }),
            );
            return;
          }
          if (url.pathname === "/oidc/token") {
            let body = "";
            for await (const data of req) {
              body += data;
            }
            const form = new URLSearchParams(body),
              basic = (req.headers.authorization ?? "").startsWith("Basic ");
            seenCodes.push(form.get("code"));
            seen.push({
              basic,
              bodyClientId: form.has("client_id"),
              bodyClientSecret: form.has("client_secret"),
              codePresent: form.has("code"),
            });
            if (mode.startsWith("filtered") && !basic) {
              res.writeHead(401, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ error: "invalid_client" }));
              return;
            }
            forwarded++;
            if (mode.endsWith("lost") && basic) {
              req.socket.destroy();
              return;
            }
            res.writeHead(503, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "temporarily_unavailable" }));
            return;
          }
          if (url.pathname === "/oidc/jwks") {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end('{"keys":[]}');
            return;
          }
          res.writeHead(404);
          res.end();
        } catch {
          res.writeHead(503);
          res.end();
        }
      },
    );
    cleanup.server = server;
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const port = server.address().port;
    issuer = "https://127.0.0.1:" + port;
    resource = "https://localhost:" + port;
    function get(url, cookie) {
      return new Promise((resolve, reject) => {
        const request = https.get(
          url,
          { ca, family: 4, headers: cookie ? { Cookie: cookie } : {} },
          (response) => {
            let body = "";
            response.on("data", (data) => (body += data));
            response.on("end", () =>
              resolve({
                status: response.statusCode,
                headers: response.headers,
                body,
              }),
            );
          },
        );
        request.on("error", reject);
        request.setTimeout(10000, () =>
          request.destroy(new Error("Probe timeout")),
        );
      });
    }
    async function stop() {
      if (child && child.exitCode === null && child.signalCode === null) {
        child.kill("SIGTERM");
        await new Promise((r) => child.once("exit", r));
      }
    }
    const result = [];
    try {
      for (mode of ["direct", "filtered", "lost", "filtered-lost"]) {
        seen = [];
        seenCodes = [];
        forwarded = 0;
        child = spawn(
          binary,
          [
            "--provider=oidc",
            "--oidc-issuer-url=" + issuer,
            "--client-id=fixture-client",
            "--client-secret-file=" + join(directory, "client-secret"),
            "--cookie-secret-file=" + join(directory, "cookie-secret"),
            "--provider-ca-file=" + join(directory, "cert.pem"),
            "--redirect-url=" + resource + "/oauth2/callback",
            "--http-address=127.0.0.1:" + rpPort,
            "--upstream=static://202",
            "--email-domain=*",
            "--scope=openid profile",
            "--oidc-email-claim=sub",
            "--code-challenge-method=S256",
            "--insecure-oidc-skip-nonce=false",
            "--cookie-name=__Host-bansho_rp",
            "--cookie-path=/",
            "--cookie-secure=true",
            "--cookie-httponly=true",
            "--cookie-expire=12h",
            "--cookie-refresh=0",
            "--cookie-samesite=lax",
            "--cookie-csrf-per-request=true",
            "--cookie-csrf-per-request-limit=8",
            "--cookie-csrf-expire=10m",
            "--reverse-proxy=true",
            "--request-logging=false",
            "--auth-logging=false",
            "--standard-logging=false",
          ],
          {
            stdio: ["ignore", "pipe", "pipe"],
            env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
          },
        );
        cleanup.child = child;
        let ready = false;
        for (let n = 0; n < 100; n++) {
          if (child.exitCode !== null) {
            break;
          }
          try {
            ready =
              (await fetch("http://127.0.0.1:" + rpPort + "/ping")).status ===
              200;
          } catch {
            // loopbackの待受け開始前は接続を再確認する。
          }
          if (ready) {
            break;
          }
          await delay(50);
        }
        assert(ready, "Native RP startup");
        const start = await get(
            resource + "/oauth2/start?rd=%2Freports%2Fmonthly",
          ),
          location = new URL(start.headers.location);
        const cookies = (start.headers["set-cookie"] ?? [])
          .map((value) => value.split(";")[0])
          .join("; ");
        assert(cookies);
        const callback = new URL(resource + "/oauth2/callback");
        callback.searchParams.set("state", location.searchParams.get("state"));
        callback.searchParams.set(
          "code",
          randomBytes(32).toString("base64url"),
        );
        callback.searchParams.set("iss", issuer);
        const response = await get(callback, cookies);
        assert(response.status >= 400);
        assert.equal(seen.length, 2);
        assert.equal(seen[0].basic, true);
        assert.equal(seen[1].basic, false);
        assert.equal(seen[1].bodyClientSecret, true);
        if (mode.startsWith("filtered")) {
          assert.equal(forwarded, 1);
        }
        assert.equal(seenCodes[0], seenCodes[1]);
        assert(
          !(response.headers["set-cookie"] ?? []).some(
            (cookie) =>
              cookie.startsWith("__Host-bansho_rp=") &&
              !cookie.startsWith("__Host-bansho_rp=;"),
          ),
        );
        result.push({
          mode,
          callbackStatus: response.status,
          requests: seen,
          sameCode: true,
          rpSessionIssued: false,
          forwarded,
        });
        await stop();
      }
      console.log(
        JSON.stringify(
          { version: lock.version, tlsVerified: true, results: result },
          null,
          2,
        ),
      );
    } finally {
      await stop();
    }
  } finally {
    const child = cleanup.child;
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
      await new Promise((resolve) => child.once("exit", resolve));
    }
    for (const server of [cleanup.reservation, cleanup.server]) {
      if (server?.listening) {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
      }
    }
    if (cleanup.directory) {
      await rm(cleanup.directory, { recursive: true });
    }
  }
}
main().catch(() => {
  console.error(
    "固定RPの隔離検証に失敗しました。配布物・接続・実行環境を確認してください。",
  );
  process.exitCode = 1;
});
