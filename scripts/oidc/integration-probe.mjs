import { logoutProbeSource } from "./logout-probe-worker.mjs";
import { promisify } from "node:util";
// 隔離検証専用。TLS reverse proxyと保護対象はfixtureで、製品gateway/RPには使わない。
import http from "node:http";
import https from "node:https";
import {
  mkdtemp,
  writeFile,
  readFile,
  chmod,
  rm,
  readdir,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { URLSearchParams, fileURLToPath, pathToFileURL } from "node:url";
import { execFile, execFileSync, spawn } from "node:child_process";
import {
  randomBytes,
  randomUUID,
  generateKeyPairSync,
  createHash,
  sign,
} from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { CryptoPasswordHasher } from "../../backend/src/adapter/outbound/crypto/password-hasher.ts";
import {
  validateRpConfig,
  renderRpConfig,
  preflightRp,
  readRpConfig,
  verifyRpBinary,
} from "./rp-config.mjs";
const execute = promisify(execFile);
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const wrangler = join(ROOT, "node_modules/wrangler/bin/wrangler.js");
const environment = {
  PATH: process.env.PATH ?? "/usr/bin:/bin",
  WRANGLER_SEND_METRICS: "false",
  CI: "true",
};
async function listen(server) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server.address().port;
}
async function freePort() {
  const server = http.createServer();
  const port = await listen(server);
  await new Promise((resolve) => server.close(resolve));
  return port;
}
async function stop(child) {
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
  }
}
function cookies(header) {
  return (header ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter(
      (part) =>
        part.startsWith("__Host-bansho_rp=") ||
        part.startsWith("__Host-bansho_rp_"),
    )
    .join("; ");
}
async function responseFrom(url, options = {}) {
  return await new Promise((resolve, reject) => {
    const req = (url.startsWith("https:") ? https : http).request(
      url,
      { ...options, timeout: 10000 },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () =>
          resolve({
            status: response.statusCode,
            headers: response.headers,
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    req.on("error", () => reject(new Error("Probe transport failure")));
    req.on("timeout", () => req.destroy(new Error("Probe timeout")));
    if (options.body) {
      req.write(options.body);
    }
    req.end();
  });
}
export async function createRpFixture(binary, playwrightModule, options = {}) {
  await verifyRpBinary(binary);
  const directory = await mkdtemp("/private/tmp/bansho-rp-integration-");
  const servers = [],
    children = [];
  let browser,
    rp,
    wranglerChild,
    issuer,
    resource,
    bridge,
    protectedMachine = false,
    fault = "",
    faultToken,
    fixtureFailure = false,
    opStarting = true;
  const counters = {
    token: 0,
    metadata: 0,
    userinfo: 0,
    jwks: 0,
    introspect: 0,
  };
  try {
    await writeFile(
      join(directory, "extensions"),
      "subjectAltName=DNS:localhost,IP:127.0.0.1\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n",
      { mode: 0o600 },
    );
    const openssl = (args) =>
      execFileSync("openssl", args, { stdio: "ignore" });
    openssl([
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      join(directory, "ca-key.pem"),
      "-out",
      join(directory, "ca.pem"),
      "-days",
      "1",
      "-subj",
      "/CN=Bansho isolated probe CA",
      "-addext",
      "basicConstraints=critical,CA:TRUE",
    ]);
    openssl([
      "req",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      join(directory, "key.pem"),
      "-out",
      join(directory, "request.pem"),
      "-subj",
      "/CN=localhost",
    ]);
    openssl([
      "x509",
      "-req",
      "-in",
      join(directory, "request.pem"),
      "-CA",
      join(directory, "ca.pem"),
      "-CAkey",
      join(directory, "ca-key.pem"),
      "-CAcreateserial",
      "-out",
      join(directory, "cert.pem"),
      "-days",
      "1",
      "-extfile",
      join(directory, "extensions"),
    ]);
    for (const name of ["ca.pem", "ca-key.pem", "key.pem", "cert.pem"]) {
      await chmod(join(directory, name), 0o600);
    }
    const ca = await readFile(join(directory, "ca.pem")),
      tls = {
        key: await readFile(join(directory, "key.pem")),
        cert: await readFile(join(directory, "cert.pem")),
      };
    const backendPort = await freePort(),
      rpPort = await freePort(),
      clientSecret = randomBytes(32).toString("base64url"),
      cookieSecret = randomBytes(32).toString("base64url"),
      serviceSecret = randomBytes(32).toString("base64url");
    const machinePaths = new Map([
      ["/.well-known/openid-configuration", "GET"],
      ["/oidc/jwks", "GET"],
      ["/oidc/token", "POST"],
      ["/oidc/userinfo", "GET"],
      ["/oidc/introspect", "POST"],
    ]);
    if (options.logoutApiProbe) {
      for (const name of ["requests", "status", "complete"]) {
        machinePaths.set("/oidc/logout/" + name, "POST");
      }
    }
    const forward = async (req, res, machine = false) => {
      const path = req.url;
      if (
        (machine || options.nativeNginx) &&
        path === "/.well-known/openid-configuration" &&
        fault.startsWith("metadata-")
      ) {
        if (
          ["metadata-redirect", "metadata-unknown-redirect"].includes(fault)
        ) {
          res
            .writeHead(fault === "metadata-redirect" ? 302 : 399, {
              Location: issuer + "/oidc/authorize",
            })
            .end();
          return;
        }
        if (fault === "metadata-html") {
          res
            .writeHead(200, { "Content-Type": "text/html" })
            .end("<h1>Access</h1>");
          return;
        }
        if (fault === "metadata-large") {
          res
            .writeHead(200, { "Content-Type": "application/json" })
            .end(" ".repeat(32769));
          return;
        }
      }
      if (
        machine &&
        (path.includes("?") || machinePaths.get(path) !== req.method)
      ) {
        res.writeHead(404).end();
        return;
      }
      if (
        machine &&
        path === "/oidc/token" &&
        (!/^Basic [A-Za-z0-9+/]+=*$/u.test(req.headers.authorization ?? "") ||
          req.rawHeaders.filter(
            (item, index) =>
              index % 2 === 0 && item.toLowerCase() === "authorization",
          ).length !== 1)
      ) {
        res.writeHead(401).end();
        return;
      }
      const headers = machine
        ? {
            host: new URL(issuer).host,
            accept: "application/json",
            "cf-access-client-secret": serviceSecret,
            "cf-access-client-id": "probe-service",
          }
        : { ...req.headers, host: new URL(issuer).host };
      if (machine && ["/oidc/token", "/oidc/introspect"].includes(path)) {
        headers["content-type"] = "application/x-www-form-urlencoded";
        headers.authorization = req.headers.authorization;
      }
      if (machine && path === "/oidc/userinfo") {
        headers.authorization = req.headers.authorization;
      }
      if (
        protectedMachine &&
        machinePaths.has(path) &&
        (headers["cf-access-client-secret"] !== serviceSecret ||
          headers["cf-access-client-id"] !== "probe-service")
      ) {
        res.writeHead(403).end();
        return;
      }
      if (
        options.logoutApiProbe &&
        path.startsWith("/oidc/logout/") &&
        fault === "logout-unavailable"
      ) {
        res.writeHead(503).end();
        return;
      }
      if (path === "/oidc/introspect") {
        counters.introspect++;
      }
      if (
        path === "/oidc/introspect" &&
        fault === "introspection-unavailable"
      ) {
        res.writeHead(503).end();
        return;
      }
      if (path === "/oidc/token") {
        counters.token++;
        if (fault === "token-503") {
          res.writeHead(503).end();
          return;
        }
      }
      if (path === "/oidc/userinfo") {
        counters.userinfo++;
      }
      if (path === "/oidc/jwks") {
        counters.jwks++;
      }
      if (path === "/.well-known/openid-configuration") {
        counters.metadata++;
      }
      let body;
      if (path === "/oidc/token") {
        const chunks = [];
        let count = 0;
        for await (const chunk of req) {
          count += chunk.length;
          if (count > 8192) {
            res.writeHead(413).end();
            return;
          }
          chunks.push(chunk);
        }
        body = Buffer.concat(chunks);
        if (fault === "pkce") {
          const form = new URLSearchParams(body.toString("utf8"));
          form.set("code_verifier", randomBytes(32).toString("base64url"));
          body = Buffer.from(form.toString());
        }
        if (fault === "redirect-uri") {
          const form = new URLSearchParams(body.toString("utf8"));
          form.set("redirect_uri", resource + "/other-callback");
          body = Buffer.from(form.toString());
        }
        if (fault === "client") {
          headers.authorization =
            "Basic " +
            Buffer.from(
              "fixture-client:" + randomBytes(32).toString("base64url"),
            ).toString("base64");
        }
        headers["content-length"] = String(body.length);
      }
      if (
        path === "/oidc/token" &&
        ["code-replay", "code-race"].includes(fault)
      ) {
        const exchange = () =>
          responseFrom("http://127.0.0.1:" + backendPort + path, {
            method: "POST",
            headers,
            body,
          });
        if (fault === "code-replay") {
          const first = await exchange();
          counters.token++;
          assert.equal(first.status, 200, "First exchange in replay probe");
          faultToken = JSON.parse(first.body.toString("utf8")).access_token;
        } else {
          const results = await Promise.all([exchange(), exchange()]);
          counters.token++;
          assert.deepEqual(
            results.map((value) => value.status).sort(),
            [200, 400],
            "Parallel exchange decision",
          );
          const winner = results.find((value) => value.status === 200);
          faultToken = JSON.parse(winner.body.toString("utf8")).access_token;
          const out = {
            ...winner.headers,
            "content-length": String(winner.body.length),
          };
          delete out["transfer-encoding"];
          res.writeHead(200, out).end(winner.body);
          return;
        }
      }
      const upstream = http.request(
        {
          hostname: "127.0.0.1",
          port: backendPort,
          path,
          method: req.method,
          headers,
        },
        (reply) => {
          if (path.startsWith("/oidc/introspect")) {
            counters.introspectStatus = reply.statusCode;
          }
          if (
            path.startsWith("/oidc/continue") &&
            reply.statusCode === 302 &&
            ["state", "callback-issuer"].includes(fault)
          ) {
            const location = new URL(reply.headers.location);
            location.searchParams.set(
              fault === "state" ? "state" : "iss",
              fault === "state"
                ? "invalid-state"
                : "https://other.example.invalid",
            );
            reply.resume();
            res
              .writeHead(302, { ...reply.headers, location: location.href })
              .end();
            return;
          }
          if (machine && reply.statusCode >= 300 && reply.statusCode < 400) {
            reply.resume();
            res.writeHead(503).end();
            return;
          }
          if (
            path === "/oidc/token" &&
            reply.statusCode === 200 &&
            fault === "token-response-loss"
          ) {
            reply.on("end", () => res.destroy());
            reply.resume();
            return;
          }
          if (
            path === "/oidc/token" &&
            reply.statusCode === 200 &&
            [
              "issuer",
              "audience",
              "nonce",
              "signature",
              "token-access-as-id",
            ].includes(fault)
          ) {
            const chunks = [];
            reply.on("data", (chunk) => chunks.push(chunk));
            reply.on("end", () => {
              const value = JSON.parse(Buffer.concat(chunks).toString("utf8")),
                parts = value.id_token.split("."),
                payload = JSON.parse(
                  Buffer.from(parts[1], "base64url").toString("utf8"),
                );
              if (fault === "issuer") {
                payload.iss = "https://other.example.invalid";
              }
              if (fault === "audience") {
                payload.aud = "other-client";
              }
              if (fault === "nonce") {
                payload.nonce = "different-nonce";
              }
              parts[1] = Buffer.from(JSON.stringify(payload)).toString(
                "base64url",
              );
              const signature = sign(
                "RSA-SHA256",
                Buffer.from(parts[0] + "." + parts[1]),
                privateKey,
              );
              if (fault === "signature") {
                signature[0] ^= 1;
              }
              parts[2] = signature.toString("base64url");
              value.id_token =
                fault === "token-access-as-id"
                  ? value.access_token
                  : parts.join(".");
              const result = JSON.stringify(value),
                out = {
                  ...reply.headers,
                  "content-length": String(Buffer.byteLength(result)),
                };
              delete out["transfer-encoding"];
              res.writeHead(200, out).end(result);
            });
            return;
          }
          res.writeHead(reply.statusCode, reply.headers);
          reply.pipe(res);
        },
      );
      upstream.on("error", () => {
        if (!opStarting) {
          fixtureFailure = true;
        }
        res.writeHead(503).end();
      });
      if (body) {
        upstream.end(body);
      } else {
        req.pipe(upstream);
      }
    };
    const serve = (req, res, machine = false) => {
      forward(req, res, machine).catch(() => {
        fixtureFailure = true;
        res.destroy();
      });
    };
    const op = https.createServer(tls, (req, res) => serve(req, res));
    servers.push(op);
    issuer =
      "https://" +
      (options.nativeNginx ? "localhost" : "127.0.0.1") +
      ":" +
      (await listen(op));
    if (options.nativeNginx) {
      const op6 = https.createServer(tls, (req, res) => serve(req, res));
      servers.push(op6);
      await new Promise((resolve, reject) => {
        op6.once("error", reject);
        op6.listen(new URL(issuer).port, "::1", resolve);
      });
    }
    const bridgeServer = https.createServer(tls, (req, res) =>
      serve(req, res, true),
    );
    servers.push(bridgeServer);
    bridge =
      "https://" +
      (options.nativeNginx ? "localhost" : "127.0.0.1") +
      ":" +
      (await listen(bridgeServer));
    const rpRequest = (path, req) =>
      responseFrom("http://127.0.0.1:" + rpPort + path, {
        method: req.method,
        headers: {
          Host: new URL(resource).host,
          Cookie: cookies(req.headers.cookie),
          "X-Forwarded-Host": new URL(resource).host,
          "X-Forwarded-Proto": "https",
        },
      });
    const web = https.createServer(tls, async (req, res) => {
      try {
        const path = new URL(req.url, resource);
        if (["/oauth2/start", "/oauth2/callback"].includes(path.pathname)) {
          let target = req.url;
          const headers = { ...req.headers };
          if (path.pathname === "/oauth2/callback" && fault === "state") {
            path.searchParams.set("state", "invalid-state");
            target = path.pathname + path.search;
          }
          if (
            path.pathname === "/oauth2/callback" &&
            fault === "missing-csrf"
          ) {
            headers.cookie = "";
          }
          const reply = await rpRequest(target, {
            method: req.method,
            headers,
          });
          res.writeHead(reply.status, reply.headers).end(reply.body);
          return;
        }
        if (path.pathname.startsWith("/oauth2/")) {
          res.writeHead(404).end();
          return;
        }
        // このfixtureはRP連携だけを検証する。毎回のIntrospectionはnginx連携の検証で確認する。
        const auth = await rpRequest("/oauth2/auth", {
          method: "GET",
          headers: req.headers,
        });
        if (auth.status !== 202) {
          res
            .writeHead(302, {
              Location: "/oauth2/start?rd=" + encodeURIComponent(req.url),
            })
            .end();
          return;
        }
        res
          .writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
          })
          .end("<h1>隔離テストの保護対象</h1>");
      } catch {
        fixtureFailure = true;
        res.writeHead(503).end();
      }
    });
    servers.push(web);
    resource =
      "https://" +
      (options.nativeNginx ? "127.0.0.1" : "localhost") +
      ":" +
      (await listen(web));
    await writeFile(join(directory, "client-secret"), clientSecret, {
      mode: 0o600,
    });
    await writeFile(join(directory, "cookie-secret"), cookieSecret, {
      mode: 0o600,
    });
    await writeFile(join(directory, "access-id"), "probe-service", {
      mode: 0o600,
    });
    await writeFile(join(directory, "access-secret"), serviceSecret, {
      mode: 0o600,
    });
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const vars = {
      PUBLIC_ORIGIN: issuer,
      OPERATING_MODE: "normal",
      PASSWORD_HASH_PROFILE: "standard-v1",
      OIDC_ENABLED: "true",
      ...(options.logoutApiProbe || options.logoutUi
        ? { OIDC_LOGOUT_ENABLED: "true" }
        : {}),
      OIDC_CONFIG: JSON.stringify({
        clientId: "fixture-client",
        clientSecretHash: createHash("sha256")
          .update(clientSecret)
          .digest("hex"),
        displayName: "サンプルアプリ",
        resourceOrigin: resource,
        redirectUri: resource + "/oauth2/callback",
        resourceAudience: "fixture-resource",
        ...(options.logoutApiProbe || options.logoutUi
          ? { postLogoutRedirectUris: [resource + "/bansho/logout/callback"] }
          : {}),
      }),
      OIDC_SIGNING_KEYS: JSON.stringify({
        activePrivateJwk: privateKey.export({ format: "jwk" }),
        previousPublicJwks: [],
      }),
    };
    const configPath = join(directory, "wrangler.json");
    const logoutWorker = join(directory, "logout-probe-worker.mjs");
    if (options.logoutApiProbe) {
      await writeFile(
        logoutWorker,
        logoutProbeSource(ROOT.replace(/\/$/u, "")),
        { mode: 0o600 },
      );
    }
    await writeFile(
      configPath,
      JSON.stringify({
        name: "bansho-rp-probe",
        main: options.logoutApiProbe
          ? logoutWorker
          : join(ROOT, "backend/src/index.ts"),
        compatibility_date: "2026-11-30",
        compatibility_flags: ["nodejs_compat"],
        workers_dev: false,
        preview_urls: false,
        assets: {
          directory: join(ROOT, "frontend/dist"),
          binding: "ASSETS",
          run_worker_first: true,
          html_handling: "none",
          not_found_handling: "none",
        },
        vars,
        d1_databases: [
          {
            binding: "DB",
            database_name: options.fullVerification
              ? "bansho-local"
              : "bansho-probe",
            database_id: options.fullVerification
              ? "00000000-0000-0000-0000-000000000000"
              : randomUUID(),
            migrations_dir: join(ROOT, "backend/migrations"),
            remote: false,
          },
        ],
      }),
      { mode: 0o600 },
    );
    await writeFile(join(directory, "empty.env"), "", { mode: 0o600 });
    const seed = async (sql) => {
      const file = join(directory, "seed.sql");
      await writeFile(file, sql, { mode: 0o600 });
      await execute(
        process.execPath,
        [
          wrangler,
          "d1",
          "execute",
          "DB",
          "--local",
          "--config",
          configPath,
          "--persist-to",
          join(directory, "state"),
          "--file",
          file,
        ],
        { cwd: ROOT, env: environment, stdio: "ignore" },
      );
    };
    const applyMigrations = async () => {
      await execute(
        process.execPath,
        [
          wrangler,
          "d1",
          "migrations",
          "apply",
          "DB",
          "--local",
          "--config",
          configPath,
          "--persist-to",
          join(directory, "state"),
        ],
        { cwd: ROOT, env: environment, stdio: "ignore" },
      );
    };
    let sql = "";
    if (options.fullVerification) {
      await applyMigrations();
    } else {
      const migrations = (await readdir(join(ROOT, "backend/migrations")))
        .filter((name) => name.endsWith(".sql"))
        .sort();
      for (const name of migrations) {
        sql += await readFile(join(ROOT, "backend/migrations", name), "utf8");
      }
    }
    const password = "fictional-rp-probe-password",
      hashed = await new CryptoPasswordHasher().hash(password);
    assert.equal(hashed.kind, "hashed", "Fixture KDF");
    const userId = randomUUID();
    sql +=
      "\nINSERT INTO general_user (internal_id,user_id_normalised,display_name,password_record,version,created_at_ms) VALUES ('" +
      userId +
      "','fixture-user','架空のユーザー','" +
      hashed.record.replaceAll("'", "''") +
      "',1,0);";
    sql += `INSERT INTO app_grant VALUES('${userId}','fixture-client','${randomUUID()}');`;
    await seed(sql);
    const startOp = async () => {
      opStarting = true;
      await stop(wranglerChild);
      wranglerChild = spawn(
        process.execPath,
        [
          wrangler,
          "dev",
          "--local",
          "--config",
          configPath,
          "--env-file",
          join(directory, "empty.env"),
          "--ip",
          "127.0.0.1",
          "--port",
          String(backendPort),
          "--inspector-port",
          "0",
          "--local-protocol",
          "http",
          "--local-upstream",
          new URL(issuer).host,
          "--upstream-protocol",
          "https",
          "--infer-origin-from-routes=false",
          "--persist-to",
          join(directory, "state"),
          "--log-level",
          "none",
          "--show-interactive-dev-session=false",
        ],
        { cwd: ROOT, env: environment, stdio: "ignore" },
      );
      children.push(wranglerChild);
      let ready = false;
      for (let i = 0; i < 100; i++) {
        try {
          ready =
            (
              await responseFrom(issuer + "/.well-known/openid-configuration", {
                ca,
                headers: {
                  "CF-Access-Client-Id": "probe-service",
                  "CF-Access-Client-Secret": serviceSecret,
                },
              })
            ).status === 200;
        } catch {
          /* loopback起動前は接続を再確認する。 */
        }
        if (ready) {
          break;
        }
        if (wranglerChild.exitCode !== null) {
          break;
        }
        await delay(100);
      }
      assert.ok(ready, "Isolated OP startup");
      opStarting = false;
    };
    await startOp();
    const bootstrapAdmin = async () => {
      const credentials = {
        userId: "fixture-admin",
        password: randomBytes(32).toString("base64url"),
      };
      const path = join(directory, "admin-input.json");
      await writeFile(path, JSON.stringify(credentials), { mode: 0o600 });
      const run = async () => {
        const { stdout } = await execute(
          "python3",
          [
            join(ROOT, "scripts/oidc/bootstrap-probe.py"),
            process.execPath,
            join(ROOT, "backend/src/adapter/inbound/cli/admin-create.ts"),
            join(directory, "state"),
            path,
          ],
          { cwd: ROOT, env: environment, encoding: "utf8" },
        );
        return JSON.parse(stdout);
      };
      const created = await run();
      assert.ok(
        created.exit === 0 && created.prompts === 3,
        "Normal bootstrap CLI",
      );
      const repeated = await run();
      assert.ok(repeated.exit === 3, "Bootstrap must refuse existing admin");
      await rm(path);
      return credentials;
    };
    await writeFile(
      join(directory, "policies.json"),
      JSON.stringify({
        policies: {
          Certificates: {
            ImportEnterpriseRoots: false,
            Install: [join(directory, "ca.pem")],
          },
        },
      }),
      { mode: 0o600 },
    );
    const playwright = await import(pathToFileURL(playwrightModule).href);
    browser = await playwright.firefox.launch({
      headless: true,
      env: {
        ...process.env,
        PLAYWRIGHT_FIREFOX_POLICIES_JSON: join(directory, "policies.json"),
      },
    });
    const config = validateRpConfig({
      version: 1,
      mode: "bridge",
      issuer,
      resourceOrigin: resource,
      clientId: "fixture-client",
      resourceAudience: "fixture-resource",
      listenPort: rpPort,
      bridgeOrigin: bridge,
      clientSecretFile: join(directory, "client-secret"),
      cookieSecretFile: join(directory, "cookie-secret"),
      providerCaFile: join(directory, "ca.pem"),
    });
    const startRp = async (mode) => {
      await stop(rp);
      protectedMachine = mode === "bridge";
      const settings = { ...config, mode };
      const settingsPath = join(directory, "settings.json");
      await writeFile(settingsPath, JSON.stringify(settings), { mode: 0o600 });
      await readRpConfig(settingsPath);
      await preflightRp(settings);
      const file = join(directory, "rp.cfg");
      await writeFile(file, renderRpConfig(settings), { mode: 0o600 });
      execFileSync(binary, ["--config=" + file, "--config-test"], {
        env: { PATH: environment.PATH },
        stdio: "ignore",
      });
      await execute(
        process.execPath,
        [
          join(ROOT, "scripts/oidc/rp.mjs"),
          "check",
          "--settings",
          settingsPath,
          "--binary",
          binary,
        ],
        { env: environment, stdio: "ignore" },
      );
      rp = spawn(binary, ["--config=" + file], {
        env: { PATH: environment.PATH },
        stdio: "ignore",
      });
      children.push(rp);
      let ready = false;
      for (let i = 0; i < 100; i++) {
        try {
          ready =
            (await responseFrom("http://127.0.0.1:" + rpPort + "/ping"))
              .status === 200;
        } catch {
          /* loopback起動前は接続を再確認する。 */
        }
        if (ready) {
          break;
        }
        if (rp.exitCode !== null) {
          break;
        }
        await delay(50);
      }
      assert.ok(ready, "Native RP startup");
    };
    return {
      assertHealthy: () =>
        assert.equal(
          fixtureFailure,
          false,
          "Fixture transport must not masquerade as a product rejection",
        ),
      restartOp: startOp,
      applyMigrations,
      bootstrapAdmin,
      detachBoundaries: async () => {
        for (const server of [bridgeServer, web]) {
          server.closeAllConnections();
          await new Promise((resolve) => server.close(resolve));
          servers.splice(servers.indexOf(server), 1);
        }
      },
      faultAccessToken: () => faultToken,
      setFault: (value) => {
        fault = value;
      },
      rpAuth: async (header) =>
        responseFrom("http://127.0.0.1:" + rpPort + "/oauth2/auth", {
          headers: { Cookie: header },
        }),
      directory,
      issuer,
      resource,
      bridge,
      config,
      password,
      userId,
      browser,
      startRp,
      counters,
      seed,
      close: async () => {
        await browser.close();
        for (const child of children.reverse()) {
          await stop(child);
        }
        for (const server of servers) {
          server.closeAllConnections();
          await new Promise((resolve) => server.close(resolve));
        }
        await rm(directory, { recursive: true, force: true });
      },
    };
  } catch (error) {
    if (browser) {
      await browser.close();
    }
    for (const child of children.reverse()) {
      await stop(child);
    }
    for (const server of servers) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
async function main() {
  const args = process.argv.slice(2);
  assert.equal(
    args.length === 4 ||
      (args.length === 5 && args[4] === "--wait-csrf-expiry"),
    true,
    "--binary <absolute> --playwright <absolute index.mjs>",
  );
  assert.equal(args[0], "--binary");
  assert.equal(args[2], "--playwright");
  const fixture = await createRpFixture(resolve(args[1]), resolve(args[3]));
  try {
    const results = [];
    for (const mode of ["direct", "bridge"]) {
      await fixture.startRp(mode);
      const context = await fixture.browser.newContext({
          viewport: { width: 1280, height: 850 },
        }),
        page = await context.newPage();
      page.setDefaultTimeout(15000);
      const before = { ...fixture.counters };
      await page.goto(fixture.resource + "/reports/monthly?view=one");
      await page.getByLabel("ユーザーID", { exact: true }).fill("fixture-user");
      await page
        .getByLabel("パスワード", { exact: true })
        .fill(fixture.password);
      await page.getByRole("button", { name: "ログイン", exact: true }).click();
      await page
        .getByRole("heading", { name: "隔離テストの保護対象" })
        .waitFor();
      assert.ok(
        page.url() === fixture.resource + "/reports/monthly?view=one",
        "Original protected page and query restored",
      );
      const cookies = await context.cookies();
      const session = cookies.find(
        (value) => value.name === "__Host-bansho_rp",
      );
      assert.ok(session);
      assert.ok(
        session.secure && session.httpOnly && session.sameSite === "Lax",
      );
      assert.equal(session.path, "/");
      assert.ok(session.expires > Date.now() / 1000 + 43000);
      assert.ok(
        cookies.some((value) => value.name === "__Host-bansho_user_session"),
      );
      await fixture.startRp(mode);
      await page.reload();
      await page
        .getByRole("heading", { name: "隔離テストの保護対象" })
        .waitFor();
      assert.equal(fixture.counters.token, before.token + 1);
      assert.ok(fixture.counters.userinfo > before.userinfo);
      assert.ok(fixture.counters.jwks > before.jwks);
      results.push({
        mode,
        login: true,
        cookieSecure: true,
        restart: true,
        tokenRequests: fixture.counters.token - before.token,
      });
      await context.close();
    }
    for (const fault of [
      "issuer",
      "audience",
      "nonce",
      "signature",
      "pkce",
      "client",
      "state",
      "missing-csrf",
    ]) {
      fixture.setFault(fault);
      await fixture.startRp("bridge");
      const context = await fixture.browser.newContext(),
        page = await context.newPage();
      page.setDefaultTimeout(15000);
      const before = fixture.counters.token;
      await page.goto(fixture.resource + "/reports/monthly");
      await page.getByLabel("ユーザーID", { exact: true }).fill("fixture-user");
      await page
        .getByLabel("パスワード", { exact: true })
        .fill(fixture.password);
      const callback = page.waitForResponse(
        (reply) =>
          reply.url().startsWith(fixture.resource + "/oauth2/callback") &&
          reply.request().isNavigationRequest(),
      );
      await page.getByRole("button", { name: "ログイン", exact: true }).click();
      const reply = await callback;
      assert.ok(reply.status() >= 400, "Native RP must refuse " + fault);
      assert.equal(
        (await context.cookies()).filter(
          (value) => value.name === "__Host-bansho_rp",
        ).length,
        0,
        "No session on " + fault,
      );
      assert.equal(
        fixture.counters.token - before,
        ["state", "missing-csrf"].includes(fault) ? 0 : 1,
        "OP transfer count",
      );
      results.push({
        fault,
        rejected: true,
        tokenRequests: fixture.counters.token - before,
      });
      await context.close();
    }
    fixture.setFault("");
    await fixture.startRp("bridge");
    {
      const context = await fixture.browser.newContext(),
        pages = [await context.newPage(), await context.newPage()];
      for (let i = 0; i < pages.length; i++) {
        await pages[i].goto(fixture.resource + "/reports/monthly?tab=" + i);
        await pages[i].getByLabel("ユーザーID", { exact: true }).waitFor();
      }
      const csrf = (await context.cookies()).filter(
        (value) =>
          value.name.includes("csrf") &&
          value.name.startsWith("__Host-bansho_rp_"),
      );
      assert.equal(csrf.length, 2);
      assert.ok(
        csrf.every(
          (value) =>
            value.secure &&
            value.httpOnly &&
            value.sameSite === "Lax" &&
            value.expires > Date.now() / 1000 + 590 &&
            value.expires < Date.now() / 1000 + 610,
        ),
      );
      let callbackUrl;
      pages[0].on("request", (request) => {
        if (request.url().startsWith(fixture.resource + "/oauth2/callback")) {
          callbackUrl = request.url();
        }
      });
      for (let i = 0; i < pages.length; i++) {
        const page = pages[i];
        await page
          .getByLabel("ユーザーID", { exact: true })
          .fill("fixture-user");
        await page
          .getByLabel("パスワード", { exact: true })
          .fill(fixture.password);
        await page
          .getByRole("button", { name: "ログイン", exact: true })
          .click();
        await page
          .getByRole("heading", { name: "隔離テストの保護対象" })
          .waitFor();
        assert.ok(
          page.url() === fixture.resource + "/reports/monthly?tab=" + i,
          "Independent return paths",
        );
      }
      const session = (await context.cookies()).find(
        (value) => value.name === "__Host-bansho_rp",
      );
      assert.ok(session);
      assert.ok(
        session.name.length + session.value.length < 4096,
        "Cookie capacity",
      );
      const good = session.name + "=" + session.value,
        bad =
          session.name +
          "=" +
          (session.value[0] === "A" ? "B" : "A") +
          session.value.slice(1);
      assert.equal((await fixture.rpAuth(good)).status, 202);
      assert.equal((await fixture.rpAuth(bad)).status, 401);
      const before = fixture.counters.token;
      assert.ok(callbackUrl);
      const replay = await pages[0].goto(callbackUrl);
      assert.ok(replay.status() >= 400, "Reused callback");
      assert.equal(
        fixture.counters.token,
        before,
        "CSRF refusal precedes exchange",
      );
      results.push({
        parallelTabs: 2,
        independentReturns: true,
        tamperedCookieRejected: true,
        callbackReplayRejected: true,
        csrf10m: true,
        cookieBytes: session.name.length + session.value.length,
      });
      await context.close();
    }
    {
      const context = await fixture.browser.newContext(),
        pages = [];
      for (let i = 0; i < 9; i++) {
        const page = await context.newPage();
        pages.push(page);
        await page.goto(fixture.resource + "/reports/monthly?slot=" + i);
        await page.getByLabel("ユーザーID", { exact: true }).waitFor();
      }
      assert.equal(
        (await context.cookies()).filter(
          (value) =>
            value.name.includes("csrf") &&
            value.name.startsWith("__Host-bansho_rp_"),
        ).length,
        8,
        "CSRF capacity",
      );
      const page = pages[0],
        before = fixture.counters.token;
      await page.getByLabel("ユーザーID", { exact: true }).fill("fixture-user");
      await page
        .getByLabel("パスワード", { exact: true })
        .fill(fixture.password);
      const callback = page.waitForResponse(
        (reply) =>
          reply.url().startsWith(fixture.resource + "/oauth2/callback") &&
          reply.request().isNavigationRequest(),
      );
      await page.getByRole("button", { name: "ログイン", exact: true }).click();
      assert.ok((await callback).status() >= 400, "Evicted CSRF refused");
      assert.equal(fixture.counters.token, before);
      results.push({ csrfCapacity: 8, ninthEvictsOldest: true });
      await context.close();
    }
    {
      const id = "u".repeat(64),
        name = "あ".repeat(100);
      await fixture.seed(
        "UPDATE general_user SET user_id_normalised='" +
          id +
          "',display_name='" +
          name +
          "' WHERE internal_id='" +
          fixture.userId +
          "';",
      );
      const context = await fixture.browser.newContext(),
        page = await context.newPage();
      await page.goto(fixture.resource + "/reports/monthly");
      await page.getByLabel("ユーザーID", { exact: true }).fill(id);
      await page
        .getByLabel("パスワード", { exact: true })
        .fill(fixture.password);
      await page.getByRole("button", { name: "ログイン", exact: true }).click();
      await page
        .getByRole("heading", { name: "隔離テストの保護対象" })
        .waitFor();
      const cookies = (await context.cookies()).filter(
        (value) =>
          value.name === "__Host-bansho_rp" ||
          /^__Host-bansho_rp_[0-9]+$/u.test(value.name),
      );
      assert.equal(
        cookies.length,
        1,
        "Current maximum claims need no cookie splitting",
      );
      assert.ok(
        cookies.every((value) => value.name.length + value.value.length < 4096),
      );
      results.push({
        maximumProfile: true,
        cookieParts: cookies.length,
        cookieBytes: cookies[0].name.length + cookies[0].value.length,
      });
      await context.close();
      await fixture.seed(
        "UPDATE general_user SET user_id_normalised='fixture-user',display_name='架空のユーザー' WHERE internal_id='" +
          fixture.userId +
          "';",
      );
    }
    for (const fault of [
      "metadata-redirect",
      "metadata-html",
      "metadata-large",
    ]) {
      fixture.setFault(fault);
      await assert.rejects(() => preflightRp(fixture.config));
      results.push({ fault, startupRefused: true });
    }
    fixture.setFault("");
    if (args[4] === "--wait-csrf-expiry") {
      const context = await fixture.browser.newContext(),
        page = await context.newPage();
      let authorizationUrl;
      page.on("request", (request) => {
        if (request.url().startsWith(fixture.issuer + "/oidc/authorize?")) {
          authorizationUrl = request.url();
        }
      });
      await page.goto(fixture.resource + "/reports/monthly");
      const csrf = (await context.cookies()).find((value) =>
        value.name.includes("csrf"),
      );
      assert.ok(csrf && authorizationUrl);
      const started = Date.now();
      console.log(
        "CSRF 10-minute natural expiry verification running; isolated resources only",
      );
      await delay(Math.max(1, csrf.expires * 1000 - Date.now() + 1000));
      assert.ok(
        !(await context.cookies()).some((value) => value.name === csrf.name),
        "Browser removes expired CSRF cookie",
      );
      await page.goto(authorizationUrl);
      await page.getByLabel("ユーザーID", { exact: true }).fill("fixture-user");
      await page
        .getByLabel("パスワード", { exact: true })
        .fill(fixture.password);
      const callback = page.waitForResponse(
        (reply) =>
          reply.url().startsWith(fixture.resource + "/oauth2/callback") &&
          reply.request().isNavigationRequest(),
      );
      const before = fixture.counters.token;
      await page.getByRole("button", { name: "ログイン", exact: true }).click();
      assert.ok((await callback).status() >= 400);
      assert.equal(fixture.counters.token, before);
      results.push({
        csrfNaturalExpiry: true,
        elapsedSeconds: Math.floor((Date.now() - started) / 1000),
        sessionIssued: false,
      });
      await context.close();
    }
    fixture.assertHealthy();
    console.log(
      JSON.stringify({
        rp: "7.15.6",
        browser: "Firefox",
        tlsValidation: true,
        results,
        scope:
          "real Bansho/D1/RP; fixture TLS bridge/resource; nginx verification is separate",
      }),
    );
  } finally {
    await fixture.close();
  }
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  main().catch(() => {
    console.error(
      "RP integration probe failed; sensitive details are suppressed",
    );
    process.exitCode = 1;
  });
}
