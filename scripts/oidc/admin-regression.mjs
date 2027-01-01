import assert from "node:assert/strict";
/** 通常のCLI作成資格情報と実画面だけで、既存管理機能・一般状態との分離を確認する。 */
export async function verifyAdminRegression(fixture, admin, generalContext) {
  let cases = 0;
  const generalPage = await generalContext.newPage();
  try {
    await generalPage.goto(fixture.issuer + "/admin");
    await generalPage
      .getByRole("heading", { name: "管理画面にログイン" })
      .waitFor();
    assert.equal(
      await generalPage.evaluate(
        async () => (await fetch("/api/admin/users")).status,
      ),
      401,
    );
    cases++;
  } finally {
    await generalPage.close();
  }
  const context = await fixture.browser.newContext(),
    page = await context.newPage();
  page.setDefaultTimeout(15000);
  try {
    await page.goto(fixture.issuer + "/admin");
    await page.getByRole("heading", { name: "管理画面にログイン" }).waitFor();
    assert.equal(
      await page.evaluate(async () => (await fetch("/api/admin/users")).status),
      401,
    );
    cases++;
    await page.getByLabel("ユーザーID", { exact: true }).fill("fixture-user");
    await page.getByLabel("パスワード", { exact: true }).fill(fixture.password);
    await page.getByRole("button", { name: "ログイン", exact: true }).click();
    await page.getByRole("alert").waitFor();
    assert.equal(
      await page.getByLabel("パスワード", { exact: true }).inputValue(),
      "",
    );
    assert.ok(
      !(await context.cookies()).some(
        (value) => value.name === "__Host-bansho_admin_session",
      ),
    );
    cases++;
    await page.getByLabel("ユーザーID", { exact: true }).fill(admin.userId);
    await page.getByLabel("パスワード", { exact: true }).fill(admin.password);
    await page.getByRole("button", { name: "ログイン", exact: true }).click();
    await page
      .getByRole("button", { name: "一般ユーザーを追加", exact: true })
      .waitFor();
    cases++;
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 900 });
      const id = "browser-" + width;
      await page
        .getByRole("button", { name: "一般ユーザーを追加", exact: true })
        .click();
      await page.getByLabel("ユーザーID", { exact: true }).fill(id);
      await page.getByLabel("表示名", { exact: true }).fill("架空の画面確認");
      await page
        .getByLabel("初期パスワード", { exact: true })
        .fill(fixture.password);
      await page.getByRole("button", { name: "追加する", exact: true }).focus();
      await page.keyboard.press("Enter");
      await page.getByRole("cell", { name: id, exact: true }).waitFor();
      cases++;
      await page
        .getByRole("row")
        .filter({ has: page.getByRole("cell", { name: id, exact: true }) })
        .getByRole("button", { name: "編集", exact: true })
        .click();
      await page.getByLabel("ユーザーID", { exact: true }).fill(id + "-edited");
      await page.getByLabel("表示名", { exact: true }).fill("架空の変更後");
      await page.getByRole("button", { name: "保存する", exact: true }).click();
      await page
        .getByRole("cell", { name: id + "-edited", exact: true })
        .waitFor();
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      cases++;
      await fixture.restartOp();
      await fixture.applyMigrations();
      await page.reload();
      await page
        .getByRole("cell", { name: id + "-edited", exact: true })
        .waitFor();
      cases++;
      await page
        .getByRole("row")
        .filter({
          has: page.getByRole("cell", { name: id + "-edited", exact: true }),
        })
        .getByRole("button", { name: "削除", exact: true })
        .click();
      await page.getByRole("button", { name: "削除する", exact: true }).focus();
      await page.keyboard.press("Enter");
      await page
        .getByRole("cell", { name: id + "-edited", exact: true })
        .waitFor({ state: "detached" });
      await page
        .getByRole("button", { name: "一般ユーザーを追加", exact: true })
        .waitFor();
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      cases++;
    }
    await page.reload();
    await page
      .getByRole("cell", { name: "fixture-user", exact: true })
      .waitFor();
    cases++;
    return cases;
  } finally {
    await context.close();
  }
}
