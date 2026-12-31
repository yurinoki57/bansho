import { verifyAdminLogout } from "../oidc/logout-admin-regression.mjs";
// 製品のOP/RP確認・結果画面を実Worker/D1・既製RP・実nginx・隔離Firefoxで通す。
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
    logoutUi: true,
    fullVerification: true,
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
    const a = await fixture.browser.newContext(),
      b = await fixture.browser.newContext(),
      page = await a.newPage(),
      other = await b.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", () => errors.push("browser script failure"));
    async function login(p) {
      await p.goto(fixture.resource + "/");
      await p.getByLabel("ユーザーID", { exact: true }).fill("fixture-user");
      await p.getByLabel("パスワード", { exact: true }).fill(fixture.password);
      await p.getByRole("button", { name: "ログイン", exact: true }).click();
      await p
        .getByRole("heading", { name: "隔離ログアウトの保護対象" })
        .waitFor();
    }
    async function begin(p) {
      await p.goto(fixture.resource + "/bansho/logout");
      await p
        .getByRole("heading", { name: "ログアウトしますか？", exact: true })
        .waitFor();
      assert.equal(new URL(p.url()).origin, fixture.issuer);
      assert.equal(new URL(p.url()).pathname, "/oidc/logout/confirm");
      assert.ok(!p.url().includes("hint"));
    }
    const cookies = async (c, origin) =>
      (await c.cookies(origin)).map((v) => v.name + "=" + v.value).join("; ");
    stage = "UI real logins";
    await login(page);
    await login(other);
    const original = await cookies(a, fixture.resource);
    stage = "UI admin end/reaccess/CRUD denial and general separation";
    const admin = await fixture.bootstrapAdmin();
    const adminCases = await verifyAdminLogout(
      fixture,
      admin,
      a,
      b,
      request,
      (value) => {
        stage = value;
      },
    );
    const shared = await a.newPage();
    await shared.goto(fixture.resource + "/");
    await shared
      .getByRole("heading", { name: "隔離ログアウトの保護対象" })
      .waitFor();
    stage = "UI normal/narrow/keyboard cancellation";
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await begin(page);
      assert.equal(
        await page
          .locator("body")
          .evaluate((e) => e.scrollWidth > globalThis.innerWidth),
        false,
      );
      assert.equal(
        await page.evaluate(
          () => globalThis.document.activeElement?.textContent,
        ),
        "ログアウトしますか？",
      );
      await page.screenshot({
        path: "/private/tmp/bansho-132-confirm-" + width + ".png",
      });
      await page.keyboard.press("Tab");
      assert.equal(
        await page.evaluate(
          () => globalThis.document.activeElement?.textContent,
        ),
        "キャンセル",
      );
      await page.keyboard.press("Enter");
      await page
        .getByRole("heading", { name: "隔離ログアウトの保護対象" })
        .waitFor();
    }
    assert.equal(
      (await request("/", { headers: { Cookie: original } })).status,
      200,
    );
    stage = "UI end and old-cookie denial";
    await begin(page);
    await page.getByRole("button", { name: "ログアウト", exact: true }).click();
    await page
      .getByRole("heading", { name: "ログアウトしました", exact: true })
      .waitFor();
    assert.equal(new URL(page.url()).origin, fixture.resource);
    assert.ok(
      !(await a.cookies(fixture.resource)).some((v) =>
        /^__Host-bansho_rp(?:_[0-9]+)?$/u.test(v.name),
      ),
    );
    assert.notEqual(
      (await request("/", { headers: { Cookie: original } })).status,
      200,
    );
    await other.goto(fixture.resource + "/");
    await other
      .getByRole("heading", { name: "隔離ログアウトの保護対象" })
      .waitFor();
    await shared.goto(fixture.resource + "/");
    await shared.getByLabel("パスワード", { exact: true }).waitFor();
    await page.getByRole("button", { name: "保護対象アプリを開く" }).click();
    await page.getByLabel("パスワード", { exact: true }).waitFor();
    await page.getByLabel("ユーザーID", { exact: true }).fill("fixture-user");
    await page.getByLabel("パスワード", { exact: true }).fill(fixture.password);
    await page.getByRole("button", { name: "ログイン", exact: true }).click();
    await page
      .getByRole("heading", { name: "隔離ログアウトの保護対象" })
      .waitFor();
    stage = "UI same-session tab denial and admin preservation";
    await shared.goto(fixture.resource + "/");
    // 上で再認証したため、新しいセッションの保護対象は利用できる。
    await shared
      .getByRole("heading", { name: "隔離ログアウトの保護対象" })
      .waitFor();
    await shared.close();
    const adminStatus = await request(
      "/api/admin/users",
      {
        headers: {
          Cookie: await cookies(a, fixture.issuer),
          Origin: fixture.issuer,
        },
      },
      fixture.issuer,
    );
    assert.equal(adminStatus.status, 200);
    stage = "UI lost committed OP response then status only";
    await begin(page);
    let ended = 0;
    await page.route("**/api/user/logout", async (route) => {
      ended++;
      const result = await request(
        "/api/user/logout",
        {
          method: "POST",
          headers: {
            ...route.request().headers(),
            Cookie: await cookies(a, fixture.issuer),
          },
          body: route.request().postData(),
        },
        fixture.issuer,
      );
      assert.equal(result.status, 200);
      await route.abort("failed");
    });
    await page.getByRole("button", { name: "ログアウト", exact: true }).click();
    await page.getByRole("button", { name: "状態を確認" }).waitFor();
    assert.equal(ended, 1);
    await page.unroute("**/api/user/logout");
    await page.getByRole("button", { name: "状態を確認" }).click();
    await page
      .getByRole("heading", { name: "ログアウトしました", exact: true })
      .waitFor();
    assert.equal(ended, 1);
    stage = "UI blocked RP deletion and explicit continuation";
    await login(page);
    await begin(page);
    await page.route("**/bansho/logout/callback?*", async (route) => {
      const url = new URL(route.request().url());
      const result = await request(url.pathname + url.search, {
        headers: {
          ...route.request().headers(),
          Cookie: await cookies(a, fixture.resource),
        },
      });
      assert.equal(result.status, 303);
      const headers = { ...result.headers };
      delete headers["set-cookie"];
      delete headers["transfer-encoding"];
      delete headers["connection"];
      await route.fulfill({
        status: result.status,
        headers,
        body: result.body,
      });
    });
    await page.getByRole("button", { name: "ログアウト", exact: true }).click();
    await page
      .getByRole("heading", {
        name: "ログアウトが一部残っています",
        exact: true,
      })
      .waitFor();
    await page.unroute("**/bansho/logout/callback?*");
    assert.equal(
      await page.getByRole("button", { name: "ログアウトを続ける" }).count(),
      0,
    );
    await page.getByRole("button", { name: "状態を確認" }).click();
    await page.getByRole("button", { name: "ログアウトを続ける" }).waitFor();
    await page.getByRole("button", { name: "ログアウトを続ける" }).click();
    await page
      .getByRole("heading", { name: "ログアウトしました", exact: true })
      .waitFor();
    stage = "UI standard cross-site form POST then clean confirmation GET";
    await login(page);
    await page.route("https://cross-site.example.invalid/", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body:
          '<!doctype html><meta charset="utf-8"><form method="post" action="' +
          fixture.issuer +
          '/oidc/logout"><button>標準POST</button></form>',
      }),
    );
    await page.goto("https://cross-site.example.invalid/");
    stage = "UI cross-site POST delivery";
    const [posted] = await Promise.all([
      page.waitForRequest(
        (req) =>
          req.url() === fixture.issuer + "/oidc/logout" &&
          req.method() === "POST",
      ),
      page.getByRole("button", { name: "標準POST" }).click(),
    ]);
    const postHeaders = await posted.allHeaders();
    assert.ok(
      !(postHeaders.cookie || "").includes("__Host-bansho_user_session="),
    );
    await page
      .getByRole("heading", { name: "ログアウトしますか？", exact: true })
      .waitFor();
    await page.getByText("fixture-user", { exact: true }).waitFor();
    await page.getByRole("button", { name: "ログアウト", exact: true }).click();
    await page
      .getByRole("heading", { name: "番所からログアウトしました", exact: true })
      .waitFor();
    assert.equal(
      await page
        .getByRole("heading", { name: "ログアウトしました", exact: true })
        .count(),
      0,
    );
    assert.equal(leaked, false);
    assert.deepEqual(errors, []);
    fixture.assertHealthy();
    console.log(
      JSON.stringify({
        cases: 8 + adminCases + 2,
        generalUiCases: 8,
        adminUiCases: adminCases,
        sharedTabAndSectionCases: 2,
        widths: [1280, 320],
        op: "production Worker/UI",
        rp: "oauth2-proxy7.15.6",
        nginx: "1.31.9",
        njs: "1.0.2",
        tlsVerified: true,
        errors: 0,
        secretsLeaked: false,
      }),
    );
  } finally {
    if (stage === "UI real logins") {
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
    "Isolated logout UI verification failed at " +
      stage +
      "; raw diagnostics suppressed",
  );
  process.exitCode = 1;
});
