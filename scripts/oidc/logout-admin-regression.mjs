import assert from "node:assert/strict";
/** 実管理画面の終了・再認証と、同じブラウザーの一般状態／別管理セッションの分離を確認する。資格情報はfixture内だけで扱う。 */
export async function verifyAdminLogout(fixture, admin, a, b, request, report) {
  const page = await a.newPage(),
    other = await b.newPage();
  page.setDefaultTimeout(10000);
  other.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", () => errors.push("script failure"));
  other.on("pageerror", () => errors.push("script failure"));
  const header = async (context) =>
    (await context.cookies(fixture.issuer))
      .map((v) => v.name + "=" + v.value)
      .join("; ");
  const session = async (context, name) =>
    (await context.cookies(fixture.issuer)).find((v) => v.name === name)?.value;
  async function login(p) {
    await p.goto(fixture.issuer + "/admin/login");
    await p.getByLabel("ユーザーID", { exact: true }).fill(admin.userId);
    await p.getByLabel("パスワード", { exact: true }).fill(admin.password);
    await p.getByRole("button", { name: "ログイン", exact: true }).click();
    await p.getByRole("link", { name: "ログアウト", exact: true }).waitFor();
  }
  try {
    report("admin real logins");
    await login(page);
    await login(other);
    const original = await header(a),
      general = await session(a, "__Host-bansho_user_session"),
      token = await page.evaluate(async () => {
        const r = await fetch("/api/admin/action-token");
        return (await r.json()).csrfToken;
      });
    assert.ok(typeof token === "string");
    report("admin keyboard cancel/focus");
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.getByRole("link", { name: "ログアウト", exact: true }).click();
      await page
        .getByRole("heading", { name: "ログアウトしますか？", exact: true })
        .waitFor();
      assert.equal(
        await page
          .locator("body")
          .evaluate((e) => e.scrollWidth > globalThis.innerWidth),
        false,
      );
      await page.keyboard.press("Tab");
      assert.equal(
        await page.evaluate(
          () => globalThis.document.activeElement?.textContent,
        ),
        "キャンセル",
      );
      await page.keyboard.press("Space");
      await page.waitForFunction(
        () => globalThis.document.activeElement?.id === "admin-logout-entry",
      );
    }
    await page.getByRole("link", { name: "ログアウト", exact: true }).click();
    await page.getByRole("button", { name: "ログアウト", exact: true }).click();
    await page
      .getByRole("status")
      .filter({ hasText: "ログアウトしました。" })
      .waitFor();
    assert.equal(new URL(page.url()).pathname, "/admin/login");
    assert.equal(await session(a, "__Host-bansho_admin_session"), undefined);
    assert.equal(await session(a, "__Host-bansho_user_session"), general);
    report("admin old HTML/API/CRUD rejection");
    const headers = {
      Cookie: original,
      Origin: fixture.issuer,
      "Sec-Fetch-Site": "same-origin",
      "Content-Type": "application/json",
      "X-CSRF-Token": token,
    };
    const oldHtml = await request("/admin", { headers }, fixture.issuer);
    assert.equal(oldHtml.status, 302);
    const targets = [
      ["GET", "/api/admin/users", undefined],
      ["GET", "/api/admin/action-token", undefined],
      [
        "POST",
        "/api/admin/users",
        {
          userId: "fixture-never-created",
          displayName: "未作成",
          password: "fictional-valid-password",
        },
      ],
      [
        "PATCH",
        "/api/admin/users/" + fixture.userId,
        {
          userId: "fixture-user",
          displayName: "変更しない",
          expectedVersion: 1,
        },
      ],
      ["DELETE", "/api/admin/users/" + fixture.userId, { expectedVersion: 1 }],
    ];
    for (const [method, path, body] of targets) {
      report(
        "admin old request " +
          method +
          " " +
          path.replace(fixture.userId, "fixture-target"),
      );
      assert.equal(
        (
          await request(
            path,
            {
              method,
              headers:
                body === undefined
                  ? headers
                  : {
                      ...headers,
                      "Content-Length": String(
                        Buffer.byteLength(JSON.stringify(body)),
                      ),
                    },
              ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            },
            fixture.issuer,
          )
        ).status,
        401,
      );
    }
    report("admin other session/general preserved");
    await other.reload();
    await other
      .getByRole("link", { name: "ログアウト", exact: true })
      .waitFor();
    const generalPage = await a.newPage();
    await generalPage.goto(fixture.resource + "/");
    await generalPage
      .getByRole("heading", { name: "隔離ログアウトの保護対象" })
      .waitFor();
    await generalPage.close();
    await login(page);
    await page.getByRole("link", { name: "ログアウト", exact: true }).click();
    report("admin committed response loss");
    let ended = 0;
    await page.route("**/api/admin/logout", async (route) => {
      ended++;
      const reply = await request(
        "/api/admin/logout",
        {
          method: "POST",
          headers: { ...route.request().headers(), Cookie: await header(a) },
          body: route.request().postData(),
        },
        fixture.issuer,
      );
      assert.equal(reply.status, 200);
      await route.abort("failed");
    });
    await page.getByRole("button", { name: "ログアウト", exact: true }).click();
    await page.getByRole("button", { name: "状態を確認" }).waitFor();
    assert.equal(ended, 1);
    await page.getByRole("button", { name: "状態を確認" }).click();
    await page
      .getByRole("status")
      .filter({ hasText: "ログアウトしました。" })
      .waitFor();
    assert.equal(ended, 1);
    report("admin recovered status/relogin");
    await page.unroute("**/api/admin/logout");
    await login(page);
    assert.equal(await session(a, "__Host-bansho_user_session"), general);
    assert.deepEqual(errors, []);
    return 8;
  } finally {
    await page.close();
    await other.close();
  }
}
