// 検証専用のnginx/RP/OP/D1だけを起動する。既存サービスへsignalを送らない。
import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";
import { checkServerIdentity } from "node:tls";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { verifyAdminRegression } from "../oidc/admin-regression.mjs";
import { createRpFixture } from "../oidc/integration-probe.mjs";
import { preflightRp } from "../oidc/rp-config.mjs";
import { readNginxConfig, prepareNginx } from "./config.mjs";
let stage = "arguments";
async function main() {
  const args = process.argv.slice(2);
  assert.ok(
    args.length === 8 &&
      args[0] === "--binary" &&
      args[2] === "--playwright" &&
      args[4] === "--nginx" &&
      args[6] === "--module",
    "Expected pinned RP, Playwright, nginx and njs module paths",
  );
  stage = "OP fixture";
  const fixture = await createRpFixture(resolve(args[1]), resolve(args[3]), {
    nativeNginx: true,
    fullVerification: true,
  });
  let nginx, app;
  try {
    stage = "normal admin bootstrap";
    const admin = await fixture.bootstrapAdmin();
    assert.ok(admin.userId && admin.password);
    const requests = [];
    app = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) {
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks).toString("utf8");
      const clean =
        !req.headers.authorization &&
        !Object.keys(req.headers).some((name) =>
          /^(?:x-auth|cf-|x-forwarded)/u.test(name),
        ) &&
        !(req.headers.cookie || "").includes("__Host-bansho_");
      requests.push({
        method: req.method,
        path: req.url,
        body,
        clean,
        cookie: req.headers.cookie,
      });
      const code =
        req.url === "/app401" ? 401 : req.url === "/app500" ? 500 : 200;
      res
        .writeHead(code, { "Content-Type": "text/html; charset=utf-8" })
        .end("<h1>隔離nginxの保護対象</h1>");
    });
    await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
    const settings = {
      version: 1,
      rpSettingsFile: join(fixture.directory, "settings.json"),
      resourceCertificateFile: join(fixture.directory, "cert.pem"),
      resourceKeyFile: join(fixture.directory, "key.pem"),
      bridgeCertificateFile: join(fixture.directory, "cert.pem"),
      bridgeKeyFile: join(fixture.directory, "key.pem"),
      opCaFile: join(fixture.directory, "ca.pem"),
      resourceBind: "127.0.0.1",
      upstreamOrigin: "http://127.0.0.1:" + app.address().port,
      upstreamCaFile: join(fixture.directory, "ca.pem"),
      pages: {
        "/": [],
        "/reports/monthly": ["view"],
        "/app401": [],
        "/app500": [],
      },
      applicationHeaders: ["Accept", "Content-Type", "Origin", "X-CSRF-Token"],
      accessClientIdFile: join(fixture.directory, "access-id"),
      accessClientSecretFile: join(fixture.directory, "access-secret"),
    };
    await writeFile(settings.rpSettingsFile, JSON.stringify(fixture.config), {
      mode: 0o600,
    });
    const settingsPath = join(fixture.directory, "nginx-settings.json"),
      output = join(fixture.directory, "generated");
    await writeFile(settingsPath, JSON.stringify(settings), { mode: 0o600 });
    stage = "generate configuration";
    await prepareNginx(await readNginxConfig(settingsPath), output);
    const wrapper = join(fixture.directory, "nginx.conf");
    await writeFile(
      wrapper,
      `load_module "${resolve(args[7])}";\nworker_processes 1;\npid ${fixture.directory}/nginx.pid;\nerror_log /dev/null;\nevents { worker_connections 128; }\nhttp { access_log off; client_body_temp_path ${fixture.directory}/client; proxy_temp_path ${fixture.directory}/proxy; include ${output}/http.conf; }\n`,
      { mode: 0o600 },
    );
    stage = "nginx config test";
    try {
      execFileSync(
        resolve(args[5]),
        ["-t", "-p", fixture.directory + "/", "-c", wrapper],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
    } catch (error) {
      const diagnostic = String(error.stderr || "")
        .split("\n")[0]
        .replace(/"[^"]*"/g, "[quoted]")
        .replace(/(?:https?:\/\/\S+|\/[^\s:]+)/g, "[path]");
      console.error(diagnostic);
      throw new Error("nginx configuration refused", { cause: error });
    }
    await fixture.detachBoundaries();
    nginx = spawn(
      resolve(args[5]),
      ["-p", fixture.directory + "/", "-c", wrapper, "-g", "daemon off;"],
      { stdio: "ignore" },
    );
    const ca = await readFile(settings.opCaFile);
    const request = (path, options = {}, base = fixture.resource) =>
      new Promise((resolve, reject) => {
        const req = https.request(
          base + path,
          {
            ca,
            servername:
              new URL(base).hostname === "127.0.0.1"
                ? ""
                : new URL(base).hostname,
            checkServerIdentity: (_name, cert) =>
              checkServerIdentity(new URL(base).hostname, cert),
            rejectUnauthorized: true,
            family: 4,
            timeout: 10000,
            ...options,
          },
          (res) => {
            const chunks = [];
            res.on("data", (chunk) => chunks.push(chunk));
            res.on("end", () =>
              resolve({
                status: res.statusCode,
                headers: res.headers,
                body: Buffer.concat(chunks),
              }),
            );
          },
        );
        req.on("error", (error) =>
          reject(new Error("Isolated nginx request failed", { cause: error })),
        );
        req.on("timeout", () => req.destroy());
        req.end(options.body);
      });
    let ready = false;
    for (let i = 0; i < 100; i++) {
      try {
        ready =
          (
            await request(
              "/.well-known/openid-configuration",
              {},
              fixture.bridge,
            )
          ).status === 200;
      } catch {
        /* 専用プロセスの起動待ち */
      }
      if (ready || nginx.exitCode !== null) {
        break;
      }
      await delay(100);
    }
    stage = "nginx bridge readiness";
    assert.ok(ready, "Isolated nginx bridge startup");
    stage = "RP startup";
    await fixture.startRp("bridge");
    stage = "page redirect";
    const navigation = await request("/reports/monthly?view=one", {
      headers: { "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" },
    });
    console.log(
      JSON.stringify({ step: "page redirect", status: navigation.status }),
    );
    assert.equal(navigation.status, 302);
    stage = "RP start redirect";
    const startReply = await request(
      "/oauth2/start?rd=%2Freports%2Fmonthly%3Fview%3Done",
    );
    console.log(
      JSON.stringify({
        step: "RP start redirect",
        status: startReply.status,
      }),
    );
    assert.equal(startReply.status, 302);
    const context = await fixture.browser.newContext(),
      page = await context.newPage();
    page.setDefaultTimeout(15000);
    stage = "login page";
    const initialPage = await page.goto(
      fixture.resource + "/reports/monthly?view=one",
    );
    console.log(
      JSON.stringify({
        step: "browser navigation",
        status: initialPage?.status(),
        atIssuer: page.url().startsWith(fixture.issuer + "/"),
        atResource: page.url().startsWith(fixture.resource + "/"),
        atLogin: page.url().startsWith(fixture.issuer + "/login?"),
      }),
    );
    await page.getByLabel("ユーザーID", { exact: true }).fill("fixture-user");
    await page.getByLabel("パスワード", { exact: true }).fill(fixture.password);
    page.on("response", (reply) => {
      if (
        reply.request().isNavigationRequest() &&
        reply.url().startsWith(fixture.resource + "/oauth2/callback?")
      ) {
        console.log(
          JSON.stringify({ step: "callback", status: reply.status() }),
        );
      }
    });
    stage = "general login mismatch and narrow layout";
    await page.setViewportSize({ width: 320, height: 850 });
    await page.getByLabel("ユーザーID", { exact: true }).fill("");
    await page.getByLabel("パスワード", { exact: true }).fill("");
    await page.getByRole("button", { name: "ログイン", exact: true }).click();
    assert.ok(
      await page
        .getByLabel("ユーザーID", { exact: true })
        .evaluate((element) => element === document.activeElement),
    );
    await page.getByLabel("ユーザーID", { exact: true }).fill("fixture-user");
    await page
      .getByLabel("パスワード", { exact: true })
      .fill("fictional-incorrect-password");
    await page.getByRole("button", { name: "ログイン", exact: true }).click();
    await page.getByRole("alert").waitFor();
    assert.equal(
      await page.getByLabel("パスワード", { exact: true }).inputValue(),
      "",
    );
    assert.equal(
      await page.getByLabel("ユーザーID", { exact: true }).inputValue(),
      "fixture-user",
    );
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.getByLabel("パスワード", { exact: true }).fill(fixture.password);
    stage = "login completion";
    const protectedReply = page.waitForResponse(
      (reply) =>
        reply.request().isNavigationRequest() &&
        reply.url().startsWith(fixture.resource + "/reports/monthly"),
    );
    await page.getByRole("button", { name: "ログイン", exact: true }).click();
    const protectedResult = await protectedReply;
    console.log(
      JSON.stringify({
        step: "protected page",
        status: protectedResult.status(),
      }),
    );
    await page.getByRole("heading", { name: "隔離nginxの保護対象" }).waitFor();
    assert.ok(
      page.url() === fixture.resource + "/reports/monthly?view=one",
      "Original page restored",
    );
    stage = "initial introspection";
    assert.ok(fixture.counters.introspect > 0);
    const cookie = (await context.cookies(fixture.resource))
      .map((value) => value.name + "=" + value.value)
      .join("; ");
    stage = "management browser regression";
    const adminCases = await verifyAdminRegression(fixture, admin, context);
    await fixture.startRp("bridge");
    await page.reload();
    await page.getByRole("heading", { name: "隔離nginxの保護対象" }).waitFor();
    stage = "general login precondition failures";
    let preconditionCases = 0;
    for (const failure of [
      "request-expired",
      "prelogin-missing",
      "origin-forged",
    ]) {
      stage = "general login precondition: " + failure;
      const isolated = await fixture.browser.newContext(),
        loginPage = await isolated.newPage();
      try {
        await loginPage.goto(fixture.resource + "/reports/monthly?view=one");
        await loginPage
          .getByLabel("ユーザーID", { exact: true })
          .fill("fixture-user");
        await loginPage
          .getByLabel("パスワード", { exact: true })
          .fill(fixture.password);
        if (failure === "request-expired") {
          const id = new URL(loginPage.url()).searchParams.get("request");
          assert.ok(/^[0-9a-f-]{36}$/u.test(id));
          await fixture.seed(
            "UPDATE general_login_request SET created_at_ms=created_at_ms-600001,authorization_expires_at_ms=authorization_expires_at_ms-600001,expires_at_ms=expires_at_ms-600001 WHERE authorization_request_id='" +
              id +
              "' AND consumed_at_ms IS NULL; UPDATE oidc_authorization_request SET created_at_ms=created_at_ms-600001,expires_at_ms=expires_at_ms-600001 WHERE internal_id='" +
              id +
              "';",
          );
        } else if (failure === "prelogin-missing") {
          await isolated.clearCookies({ name: "__Host-bansho_user_prelogin" });
        } else {
          const preloginCookies = (await isolated.cookies(fixture.issuer))
            .map((value) => value.name + "=" + value.value)
            .join("; ");
          await loginPage.route("**/api/user/login", async (route) => {
            const result = await request(
              "/api/user/login",
              {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Origin: "https://other.example.invalid",
                  Cookie: preloginCookies,
                },
                body: route.request().postData(),
              },
              fixture.issuer,
            );
            await route.fulfill({
              status: result.status,
              contentType: "application/json",
              body: result.body,
            });
          });
        }
        const beforeToken = fixture.counters.token;
        const reply = loginPage.waitForResponse(
          (response) => response.url() === fixture.issuer + "/api/user/login",
        );
        await loginPage
          .getByRole("button", { name: "ログイン", exact: true })
          .click();
        assert.equal((await reply).status(), 403);
        if (failure === "request-expired") {
          await loginPage
            .getByRole("heading", {
              name: "ログイン操作の有効期限が切れました",
            })
            .waitFor();
          assert.equal(
            await loginPage.getByLabel("ユーザーID", { exact: true }).count(),
            0,
          );
        }
        assert.equal(fixture.counters.token, beforeToken);
        assert.ok(
          !(await isolated.cookies()).some(
            (value) =>
              value.name === "__Host-bansho_user_session" ||
              value.name === "__Host-bansho_rp",
          ),
        );
        preconditionCases++;
      } finally {
        await isolated.close();
      }
    }
    stage = "access boundary cases";
    let count = 3 + adminCases + preconditionCases;
    for (const [path, expected] of [
      ["/oauth2/auth", 404],
      ["/oauth2/sign_in", 404],
      ["/_bansho_check", 404],
      ["/_bansho_rp_auth", 404],
      ["/_bansho_introspect", 404],
      ["/api/private", 401],
      ["/assets/private.js", 401],
    ]) {
      assert.equal((await request(path)).status, expected, path);
      count++;
    }
    for (const rd of [
      "https://other.example.invalid/",
      "//other.example.invalid/",
      "/api/private",
      "/reports/monthly?token=bad",
      "/reports/monthly?view=one&view=two",
      "/%2e%2e/",
    ]) {
      assert.equal(
        (await request("/oauth2/start?rd=" + encodeURIComponent(rd))).status,
        400,
        "Unsafe return path",
      );
      count++;
    }
    for (const path of ["/oidc/authorize", "/login", "/admin", "/unknown"]) {
      assert.equal((await request(path, {}, fixture.bridge)).status, 404);
      count++;
    }
    const beforeToken = fixture.counters.token;
    assert.equal(
      (
        await request(
          "/oidc/token",
          {
            method: "POST",
            body: "client_id=fixture-client&client_secret=fictional",
          },
          fixture.bridge,
        )
      ).status,
      401,
    );
    assert.equal(fixture.counters.token, beforeToken);
    count++;
    assert.equal(
      (
        await request("/reports/monthly", {
          method: "POST",
          body: "must-not-be-replayed",
          headers: {
            "Sec-Fetch-Mode": "navigate",
            "Sec-Fetch-Dest": "document",
          },
        })
      ).status,
      401,
    );
    count++;
    const before = fixture.counters.introspect;
    assert.equal(
      (
        await request("/api/private", {
          method: "POST",
          body: "preserved-update",
          headers: {
            Cookie: cookie + "; app=visible",
            Authorization: "Bearer forged",
            "X-Auth-Request-User": "forged",
            "CF-Access-Client-Secret": "forged",
          },
        })
      ).status,
      200,
    );
    assert.equal(fixture.counters.introspect, before + 1);
    assert.ok(
      requests.at(-1).clean &&
        requests.at(-1).body === "preserved-update" &&
        requests.at(-1).cookie === "app=visible",
    );
    count++;
    assert.equal(
      (
        await request("/app401", {
          headers: {
            Cookie: cookie,
            "Sec-Fetch-Mode": "navigate",
            "Sec-Fetch-Dest": "document",
          },
        })
      ).status,
      401,
    );
    count++;
    assert.equal(
      (await request("/app500", { headers: { Cookie: cookie } })).status,
      500,
    );
    count++;
    assert.equal(
      (
        await request("/reports/monthly", {
          headers: { Cookie: cookie, Host: "other.example.invalid" },
        })
      ).status,
      421,
    );
    count++;
    stage = "ID edit and online failure";
    await fixture.seed(
      "UPDATE general_user SET user_id_normalised='fixture-renamed', display_name='変更後の表示名' WHERE internal_id='" +
        fixture.userId +
        "';",
    );
    assert.equal(
      (await request("/api/private", { headers: { Cookie: cookie } })).status,
      200,
    );
    assert.ok(
      (await fixture.rpAuth(cookie)).headers["x-auth-request-user"] ===
        fixture.userId,
    );
    count++;
    let appCount = requests.length;
    fixture.setFault("introspection-unavailable");
    assert.equal(
      (await request("/api/private", { headers: { Cookie: cookie } })).status,
      503,
    );
    assert.equal(requests.length, appCount);
    fixture.setFault("");
    count++;
    stage = "idle and absolute expiry";
    await fixture.seed(
      "UPDATE general_session SET created_at_ms=created_at_ms-7200000,absolute_expires_at_ms=absolute_expires_at_ms-7200000,last_used_at_ms=last_used_at_ms-3600001;",
    );
    assert.equal(
      (await request("/api/private", { headers: { Cookie: cookie } })).status,
      401,
    );
    assert.equal(requests.length, appCount);
    await fixture.seed(
      "UPDATE general_session SET created_at_ms=created_at_ms+7200000,absolute_expires_at_ms=absolute_expires_at_ms+7200000,last_used_at_ms=last_used_at_ms+3600001;",
    );
    count++;
    await fixture.seed(
      "UPDATE general_session SET created_at_ms=created_at_ms-43200001,absolute_expires_at_ms=absolute_expires_at_ms-43200001,last_used_at_ms=last_used_at_ms-43200001;",
    );
    assert.equal(
      (await request("/api/private", { headers: { Cookie: cookie } })).status,
      401,
    );
    assert.equal(requests.length, appCount);
    await fixture.seed(
      "UPDATE general_session SET created_at_ms=created_at_ms+43200001,absolute_expires_at_ms=absolute_expires_at_ms+43200001,last_used_at_ms=last_used_at_ms+43200001;",
    );
    count++;
    assert.equal(
      (await request("/api/private", { headers: { Cookie: cookie } })).status,
      200,
    );
    count++;
    appCount = requests.length;
    stage = "parent invalidation";
    await fixture.seed(
      "DELETE FROM general_session WHERE general_user_id='" +
        fixture.userId +
        "';",
    );
    assert.equal(
      (await request("/api/private", { headers: { Cookie: cookie } })).status,
      401,
    );
    assert.equal(requests.length, appCount);
    count++;
    const loginAgain = async (userId) => {
      const nextContext = await fixture.browser.newContext(),
        nextPage = await nextContext.newPage();
      try {
        await nextPage.goto(fixture.resource + "/reports/monthly?view=one");
        await nextPage.getByLabel("ユーザーID", { exact: true }).fill(userId);
        await nextPage
          .getByLabel("パスワード", { exact: true })
          .fill(fixture.password);
        await nextPage
          .getByRole("button", { name: "ログイン", exact: true })
          .click();
        await nextPage
          .getByRole("heading", { name: "隔離nginxの保護対象" })
          .waitFor();
        return (await nextContext.cookies(fixture.resource))
          .map((value) => value.name + "=" + value.value)
          .join("; ");
      } finally {
        await nextContext.close();
      }
    };
    stage = "fresh session after invalidation";
    const freshCookie = await loginAgain("fixture-renamed");
    assert.equal(
      (await request("/api/private", { headers: { Cookie: freshCookie } }))
        .status,
      200,
    );
    count++;
    stage = "delete and reuse ID";
    const replacementId = randomUUID();
    await fixture.seed(
      "INSERT INTO general_user (internal_id,user_id_normalised,display_name,password_record,version,created_at_ms) SELECT '" +
        replacementId +
        "','fixture-user',display_name,password_record,1,created_at_ms FROM general_user WHERE internal_id='" +
        fixture.userId +
        "'; DELETE FROM general_user WHERE internal_id='" +
        fixture.userId +
        `'; INSERT INTO app_grant VALUES('${replacementId}','fixture-client','${randomUUID()}');`,
    );
    appCount = requests.length;
    assert.equal(
      (await request("/api/private", { headers: { Cookie: freshCookie } }))
        .status,
      401,
    );
    assert.equal(requests.length, appCount);
    count++;
    const replacementCookie = await loginAgain("fixture-user");
    assert.ok(
      (await fixture.rpAuth(replacementCookie)).headers[
        "x-auth-request-user"
      ] === replacementId,
    );
    assert.equal(
      (await request("/api/private", { headers: { Cookie: freshCookie } }))
        .status,
      401,
    );
    count++;
    stage = "metadata gate failures";
    for (const fault of [
      "metadata-redirect",
      "metadata-unknown-redirect",
      "metadata-html",
      "metadata-large",
    ]) {
      fixture.setFault(fault);
      const response = await request(
        "/.well-known/openid-configuration",
        {},
        fixture.bridge,
      );
      assert.equal(response.status, fault.includes("redirect") ? 503 : 200);
      assert.equal(response.headers.location, undefined);
      await assert.rejects(() => preflightRp(fixture.config));
      count++;
    }
    fixture.setFault("");
    stage = "token retry suppression";
    for (const fault of [
      "token-503",
      "token-response-loss",
      "issuer",
      "audience",
      "nonce",
      "signature",
      "pkce",
      "client",
      "redirect-uri",
      "token-access-as-id",
      "state",
      "callback-issuer",
      "missing-csrf",
      "code-replay",
      "code-race",
    ]) {
      fixture.setFault(fault);
      await fixture.startRp("bridge");
      const failedContext = await fixture.browser.newContext(),
        failedPage = await failedContext.newPage();
      try {
        const tokenBefore = fixture.counters.token;
        await failedPage.goto(fixture.resource + "/reports/monthly?view=one");
        if (fault === "missing-csrf") {
          await failedContext.clearCookies({
            name: /^__Host-bansho_rp_.*_csrf$/u,
          });
        }
        await failedPage
          .getByLabel("ユーザーID", { exact: true })
          .fill("fixture-user");
        await failedPage
          .getByLabel("パスワード", { exact: true })
          .fill(fixture.password);
        const callback = failedPage.waitForResponse(
          (reply) =>
            reply.request().isNavigationRequest() &&
            reply.url().startsWith(fixture.resource + "/oauth2/callback?"),
        );
        await failedPage
          .getByRole("button", { name: "ログイン", exact: true })
          .click();
        const callbackStatus = (await callback).status();
        assert.ok(callbackStatus >= 400, "Fault must reject callback");
        assert.equal(
          fixture.counters.token - tokenBefore,
          ["state", "callback-issuer", "missing-csrf"].includes(fault)
            ? 0
            : ["code-replay", "code-race"].includes(fault)
              ? 2
              : 1,
        );
        if (["code-replay", "code-race"].includes(fault)) {
          const result = await request(
            "/oidc/userinfo",
            {
              headers: {
                Authorization: "Bearer " + fixture.faultAccessToken(),
              },
            },
            fixture.bridge,
          );
          assert.equal(result.status, 401, "Replayed token must be inactive");
        }
        assert.ok(
          !(await failedContext.cookies()).some(
            (value) => value.name === "__Host-bansho_rp",
          ),
        );
        count++;
      } finally {
        await failedContext.close();
      }
    }
    fixture.setFault("");
    fixture.assertHealthy();
    assert.ok(requests.every((value) => value.clean));
    await context.close();
    console.log(
      JSON.stringify({
        nginx: "1.31.9",
        njs: "1.0.2",
        rp: "7.15.6",
        browser: "Firefox",
        tlsValidation: true,
        cases: count,
        login: true,
        everyRequestIntrospection: true,
        deletionRefused: true,
        scope: "isolated native processes, real OP/local D1; no deployment",
      }),
    );
  } finally {
    console.log(
      JSON.stringify({ step: "connection counts", ...fixture.counters }),
    );
    if (nginx && nginx.exitCode === null && nginx.signalCode === null) {
      nginx.kill("SIGTERM");
      await new Promise((resolve) => nginx.once("exit", resolve));
    }
    if (app) {
      app.closeAllConnections();
      await new Promise((resolve) => app.close(resolve));
    }
    await fixture.close();
  }
}
main().catch((error) => {
  const category = String(error.cause?.code || "");
  if (/^[A-Z_]{1,32}$/u.test(category)) {
    console.error(category);
  }
  const point = String(error.stack).match(/integration-probe\.mjs:\d+:\d+/);
  if (point) {
    console.error(point[0]);
  }
  if (
    error.code === "ERR_ASSERTION" &&
    typeof error.actual === "number" &&
    typeof error.expected === "number"
  ) {
    console.error(
      JSON.stringify({
        actualStatus: error.actual,
        expectedStatus: error.expected,
      }),
    );
  }
  const reason = String(error.message).match(/NS_ERROR_[A-Z_]+/);
  if (reason) {
    console.error(reason[0]);
  }
  console.error(
    "nginx integration probe failed at " +
      stage +
      "; sensitive details are suppressed",
  );
  process.exitCode = 1;
});
