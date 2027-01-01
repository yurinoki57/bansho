// 実OPのDI/UseCase/HTTP Adapter・既製RP・実nginx/njsの隔離component probe。OP確認UIの代替はfixtureだけに置く。
import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { createRpFixture } from "../oidc/integration-probe.mjs";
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
  );
  stage = "fixture";
  const fixture = await createRpFixture(resolve(args[1]), resolve(args[3]), {
    nativeNginx: true,
    logoutApiProbe: true,
  });
  let app, nginx;
  try {
    let leaked = false;
    app = http.createServer((req, res) => {
      if (
        req.headers.authorization ||
        (req.headers.cookie || "").includes("__Host-bansho_")
      ) {
        leaked = true;
      }
      res
        .writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        })
        .end("<h1>隔離ログアウトの保護対象</h1>");
    });
    await new Promise((r) => app.listen(0, "127.0.0.1", r));
    const settings = {
      version: 1,
      logoutEnabled: true,
      rpSettingsFile: join(fixture.directory, "settings.json"),
      resourceCertificateFile: join(fixture.directory, "cert.pem"),
      resourceKeyFile: join(fixture.directory, "key.pem"),
      bridgeCertificateFile: join(fixture.directory, "cert.pem"),
      bridgeKeyFile: join(fixture.directory, "key.pem"),
      opCaFile: join(fixture.directory, "ca.pem"),
      resourceBind: "127.0.0.1",
      upstreamOrigin: "http://127.0.0.1:" + app.address().port,
      upstreamCaFile: join(fixture.directory, "ca.pem"),
      pages: { "/": [] },
      applicationHeaders: ["Accept", "Content-Type"],
      accessClientIdFile: join(fixture.directory, "access-id"),
      accessClientSecretFile: join(fixture.directory, "access-secret"),
    };
    const settingsPath = join(fixture.directory, "nginx-settings.json"),
      output = join(fixture.directory, "generated"),
      wrapper = join(fixture.directory, "nginx.conf");
    await writeFile(settings.rpSettingsFile, JSON.stringify(fixture.config), {
      mode: 0o600,
    });
    await writeFile(settingsPath, JSON.stringify(settings), { mode: 0o600 });
    await prepareNginx(await readNginxConfig(settingsPath), output);
    await writeFile(
      wrapper,
      `load_module "${resolve(args[7])}";\nworker_processes 1;\npid ${fixture.directory}/nginx.pid;\nerror_log /dev/null;\nevents {worker_connections 128;}\nhttp {access_log off; client_body_temp_path ${fixture.directory}/client; proxy_temp_path ${fixture.directory}/proxy; include ${output}/http.conf;}\n`,
      { mode: 0o600 },
    );
    stage = "nginx syntax";
    execFileSync(
      resolve(args[5]),
      ["-t", "-p", fixture.directory + "/", "-c", wrapper],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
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
            rejectUnauthorized: true,
            family: 4,
            timeout: 10000,
            ...options,
          },
          (res) => {
            const chunks = [];
            res.on("data", (c) => chunks.push(c));
            res.on("end", () =>
              resolve({
                status: res.statusCode,
                headers: res.headers,
                body: Buffer.concat(chunks),
              }),
            );
          },
        );
        req.on("error", () => reject(new Error("Isolated TLS request failed")));
        req.on("timeout", () => req.destroy());
        req.end(options.body);
      });
    stage = "nginx readiness";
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
        /* 専用nginxの起動待ち */
      }
      if (ready || nginx.exitCode !== null) {
        break;
      }
      await delay(100);
    }
    assert.ok(ready);
    stage = "RP startup";
    await fixture.startRp("bridge");
    const a = await fixture.browser.newContext({
        extraHTTPHeaders: { Accept: "application/json" },
      }),
      b = await fixture.browser.newContext({
        extraHTTPHeaders: { Accept: "application/json" },
      }),
      page = await a.newPage(),
      other = await b.newPage();
    for (const p of [page, other]) {
      p.setDefaultTimeout(10000);
      p.on("response", (response) => {
        if (new URL(response.url()).pathname === "/oauth2/callback") {
          console.log(
            JSON.stringify({ step: "callback", status: response.status() }),
          );
        }
      });
    }
    async function login(p) {
      await p.goto(fixture.resource + "/");
      await p.getByLabel("ユーザーID", { exact: true }).fill("fixture-user");
      await p.getByLabel("パスワード", { exact: true }).fill(fixture.password);
      await p.getByRole("button", { name: "ログイン", exact: true }).click();
      await p
        .getByRole("heading", { name: "隔離ログアウトの保護対象" })
        .waitFor();
    }
    const rpCookie = async (c) =>
      (await c.cookies(fixture.resource))
        .filter((v) => /^__Host-bansho_rp(?:_[0-9]+)?$/u.test(v.name))
        .map((v) => v.name + "=" + v.value)
        .join("; ");
    const begin = async (p) => {
      const reply = await p.goto(fixture.resource + "/bansho/logout");
      console.log(
        JSON.stringify({
          step: "logout entry",
          status: reply.status(),
          path: new URL(p.url()).pathname,
        }),
      );
      if (reply.status() !== 200) {
        try {
          const result = JSON.parse(await p.locator("body").innerText());
          if (
            ["pending", "limit", "absent", "unknown"].includes(result.status)
          ) {
            console.log(
              JSON.stringify({ step: "entry status", status: result.status }),
            );
          }
        } catch {
          /* HTMLなどの本文は出力しない。 */
        }
      }
      assert.equal(reply.status(), 200);
      assert.equal(new URL(p.url()).origin, fixture.issuer);
      return JSON.parse(await p.locator("body").innerText());
    };
    const cookieHeader = async (context, origin) =>
      (await context.cookies(origin))
        .map((cookie) => cookie.name + "=" + cookie.value)
        .join("; ");
    const end = async (p, operation, action = "") => {
      await p.goto(fixture.issuer + "/__logout_component_probe");
      return await p.evaluate(
        async ({ operation, action }) => {
          const reply = await fetch("/api/user/logout" + action, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(
              action === "/cancel"
                ? {
                    operationId: operation.operationId,
                    csrfToken: operation.csrfToken,
                  }
                : operation,
            ),
          });
          return { status: reply.status, body: await reply.json() };
        },
        { operation, action },
      );
    };
    stage = "two real logins";
    await login(page);
    await login(other);
    const original = await rpCookie(a);
    stage = "confirmation alone does not log out";
    let operation = await begin(page);
    const stillActive = await request("/", { headers: { Cookie: original } });
    console.log(
      JSON.stringify({
        step: "prepared protection",
        status: stillActive.status,
      }),
    );
    assert.equal(stillActive.status, 200);
    stage = "cancel and login start";
    const cancelReply = await end(page, operation, "/cancel");
    console.log(
      JSON.stringify({ step: "OP cancel", status: cancelReply.status }),
    );
    assert.equal(cancelReply.status, 200);
    const cancelledResponse = await page.goto(
      fixture.resource + "/bansho/logout/cancel?state=" + operation.state,
    );
    console.log(
      JSON.stringify({
        step: "RP cancel",
        status: cancelledResponse.status(),
        path: new URL(page.url()).pathname,
      }),
    );
    await page
      .getByRole("heading", { name: "隔離ログアウトの保護対象" })
      .waitFor();
    assert.equal(
      (
        await request("/oauth2/start?rd=%2F", {
          headers: { Cookie: await cookieHeader(a, fixture.resource) },
        })
      ).status,
      302,
    );
    stage = "end target and hold RP cookie";
    operation = await begin(page);
    const ended = await end(page, operation);
    assert.equal(ended.status, 200);
    assert.equal(
      (await request("/", { headers: { Cookie: original } })).status,
      401,
    );
    assert.equal(
      (
        await request("/oauth2/start?rd=%2F", {
          headers: { Cookie: await cookieHeader(a, fixture.resource) },
        })
      ).status,
      409,
    );
    stage = "complete RP and verify both";
    await page.goto(ended.body.next);
    assert.deepEqual(JSON.parse(await page.locator("body").innerText()), {
      status: "complete",
    });
    assert.equal(await rpCookie(a), "");
    await other.reload();
    await other
      .getByRole("heading", { name: "隔離ログアウトの保護対象" })
      .waitFor();
    stage = "invalid state and fixed routes";
    for (const path of [
      "/bansho/logout?rd=https://evil.example.invalid",
      "/bansho/logout/callback?state=bad",
      "/bansho/logout/result?state=bad",
    ]) {
      assert.equal((await request(path)).status, 400);
    }
    for (const path of [
      "/_bansho_rp_signout",
      "/_bansho_logout_status",
      "/oauth2/sign_out",
    ]) {
      assert.equal((await request(path)).status, 404);
    }
    stage = "lost RP deletion response";
    await login(page);
    operation = await begin(page);
    const partialEnd = await end(page, operation);
    assert.equal(partialEnd.status, 200);
    await page.route("**/bansho/logout/callback?**", async (route) => {
      const reply = await request(
        new URL(route.request().url()).pathname +
          new URL(route.request().url()).search,
        { headers: route.request().headers() },
      );
      const headers = { ...reply.headers };
      delete headers["set-cookie"];
      await route.fulfill({ status: reply.status, headers, body: reply.body });
    });
    await page.goto(partialEnd.body.next);
    assert.deepEqual(JSON.parse(await page.locator("body").innerText()), {
      status: "partial",
    });
    assert.ok(await rpCookie(a));
    await page.unroute("**/bansho/logout/callback?**");
    const operationCookie = (await a.cookies(fixture.resource)).find((v) =>
      v.name.startsWith("__Host-bansho_logout_"),
    );
    const csrfToken = operationCookie.value.split(".")[2];
    stage = "explicit remaining operation";
    const resumeBody = JSON.stringify({ state: operation.state, csrfToken });
    assert.equal(
      (
        await request("/bansho/logout/continue", {
          method: "POST",
          headers: {
            Cookie: await cookieHeader(a, fixture.resource),
            Origin: "https://evil.example.invalid",
            "Content-Type": "application/json",
          },
          body: resumeBody,
        })
      ).status,
      403,
    );
    const continued = await request("/bansho/logout/continue", {
      method: "POST",
      headers: {
        Cookie: await cookieHeader(a, fixture.resource),
        Origin: fixture.resource,
        "Content-Type": "application/json",
      },
      body: resumeBody,
    });
    assert.equal(continued.status, 200);
    for (const cookie of continued.headers["set-cookie"] || []) {
      const pair = cookie.split(";", 1)[0],
        at = pair.indexOf("=");
      assert.ok(
        /^__Host-bansho_rp(?:_[0-9]+|_[A-Za-z0-9_-]{8}_csrf)?=$/u.test(pair),
      );
      await a.clearCookies({ name: pair.slice(0, at) });
    }
    await page.goto(
      fixture.resource + JSON.parse(continued.body.toString("utf8")).next,
    );
    assert.deepEqual(JSON.parse(await page.locator("body").innerText()), {
      status: "complete",
    });
    stage = "another RP target is preserved";
    await login(page);
    operation = await begin(page);
    const changedEnd = await end(page, operation);
    stage = "OP outage is not absence or success";
    fixture.setFault("logout-unavailable");
    assert.equal(
      (
        await request("/bansho/logout/result?state=" + operation.state, {
          headers: { Cookie: await cookieHeader(a, fixture.resource) },
        })
      ).status,
      503,
    );
    fixture.setFault("");
    const otherCookies = (await b.cookies(fixture.resource)).filter((v) =>
      /^__Host-bansho_rp(?:_[0-9]+)?$/u.test(v.name),
    );
    await a.addCookies(otherCookies);
    await page.goto(changedEnd.body.next);
    assert.deepEqual(JSON.parse(await page.locator("body").innerText()), {
      status: "changed",
    });
    assert.equal(await rpCookie(a), await rpCookie(b));
    assert.equal(
      (
        await request("/oauth2/start?rd=%2F", {
          headers: { Cookie: await cookieHeader(a, fixture.resource) },
        })
      ).status,
      302,
    );

    stage = "RP absence is not global completion";
    const absent = await request("/bansho/logout");
    assert.equal(absent.status, 200);
    assert.deepEqual(JSON.parse(absent.body.toString("utf8")), {
      status: "absent",
    });
    assert.equal(leaked, false);
    fixture.assertHealthy();
    console.log(
      JSON.stringify({
        cases: 13,
        op: "real DI/UseCase/HTTP Adapter (confirmation presentation replaced only in fixture)",
        rp: "oauth2-proxy7.15.6",
        nginx: "1.31.9",
        njs: "1.0.2",
        engine: "njs",
        tlsVerified: true,
        secretsLeaked: false,
      }),
    );
  } finally {
    if (stage === "two real logins") {
      console.log(
        JSON.stringify({
          step: "OP metrics",
          token: fixture.counters.token,
          introspect: fixture.counters.introspect,
          status: fixture.counters.introspectStatus,
        }),
      );
    }
    if (nginx) {
      nginx.kill("SIGTERM");
      await Promise.race([
        new Promise((r) => nginx.once("exit", r)),
        delay(2000),
      ]);
    }
    if (app) {
      app.closeAllConnections();
      await new Promise((r) => app.close(r));
    }
    await fixture.close();
  }
}
main().catch((error) => {
  if (error.stderr) {
    console.error(
      String(error.stderr)
        .split("\n")
        .slice(0, 2)
        .map((line) =>
          line
            .replace(/"[^"]*"/g, "[quoted]")
            .replace(
              /\/private\/tmp\/bansho-rp-integration-[^/\s]+/g,
              "[fixture]",
            ),
        )
        .join("\n"),
    );
  }
  console.error(
    "Isolated logout component verification failed at " +
      stage +
      "; raw diagnostics suppressed",
  );
  process.exitCode = 1;
});
