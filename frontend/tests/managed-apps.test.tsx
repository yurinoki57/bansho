import { AppForm } from "../src/features/admin-apps/AppForm";
import {
  initialPolicy,
  parsePolicy,
  samePolicy,
} from "../src/features/admin-apps/policy";
import { afterEach, expect, it, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AdminPage } from "../src/features/admin-shell/AdminPage";
import { write } from "../src/features/admin-apps/api";
import { validate } from "../src/features/admin-apps/validation";
const app = {
  displayName: "読書",
  resourceOrigin: "https://example.test",
  redirectUris: ["https://example.test/login"],
  postLogoutRedirectUris: ["https://example.test/logout"],
  clientId: "reading",
  resourceAudience: "reading",
  version: 2,
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/admin");
});
it("取得失敗はToastだけを閉じても再試行でき、期限切れは共通画面へ一度だけ遷移する", async () => {
  window.history.replaceState(null, "", "/admin?view=apps");
  const navigate = vi.fn();
  const fetcher = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce(
      Response.json({ error: { code: "SESSION_EXPIRED" } }, { status: 401 }),
    );
  vi.stubGlobal("fetch", fetcher);
  render(<AdminPage navigate={navigate} retry={vi.fn()} setHidden={vi.fn()} />);
  await screen.findByText("連携アプリを取得できませんでした。");
  expect(navigate).not.toHaveBeenCalled();
  const keyboard = userEvent.setup();
  await keyboard.click(screen.getByRole("button", { name: "通知を閉じる" }));
  await keyboard.click(screen.getByRole("button", { name: "一覧を再取得" }));
  await screen.findByText("管理ログイン画面に移動しています…");
  expect(navigate).toHaveBeenCalledExactlyOnceWith(
    "/admin/login?reason=expired",
  );
  expect(screen.queryByText("管理コンソール")).toBeNull();
});
it("競合と送信後の応答喪失を区別し二重送信しない", async () => {
  for (const conflict of [true, false]) {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(
      Response.json({
        csrfToken: "A".repeat(43),
        expiresAt: Date.now() + 60000,
      }),
    );
    if (conflict) {
      request.mockResolvedValueOnce(
        Response.json({ error: { code: "VERSION_CONFLICT" } }, { status: 409 }),
      );
    } else {
      request.mockRejectedValueOnce(new Error());
    }
    vi.stubGlobal("fetch", request);
    expect(
      await write(
        { method: "DELETE", target: app },
        new AbortController().signal,
      ),
    ).toEqual({ kind: conflict ? "conflict" : "unknown" });
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1]?.[0]).toBe("/api/admin/apps/reading");
  }
});
it("登録の入力規則と編集時の自分自身を区別する", () => {
  expect(validate(app, [app], app)).toEqual({});
  expect(
    Object.keys(
      validate(
        {
          ...app,
          redirectUris: ["https://other.example.test/"],
          postLogoutRedirectUris: [],
        },
        [app],
      ),
    ).sort(),
  ).toEqual(["displayName", "postLogoutRedirectUris", "redirectUris"]);
});

it("単位を変えても同じ秒数なら変更なし。省略・無効・毎回認証を区別する", () => {
  const policy = {
    browserContinuation: false,
    sessionPolicy: { idleSeconds: 7200, absoluteSeconds: 86401 },
    defaultMaxAge: 0,
  };
  const draft = initialPolicy(policy);
  expect(draft.idleSeconds).toEqual({ value: "2", factor: 3600 });
  expect(draft.absoluteSeconds.factor).toBe(1);
  draft.idleSeconds = { value: "120", factor: 60 };
  expect(samePolicy(policy, parsePolicy(draft).policy)).toBe(true);
  expect(samePolicy({}, { browserContinuation: false })).toBe(false);
  expect(samePolicy({}, { defaultMaxAge: 0 })).toBe(false);
  draft.idleSeconds.value = "";
  expect(parsePolicy(draft).errors.absoluteSeconds).toBeTruthy();
  draft.idleSeconds.value = "1.5";
  draft.defaultMaxAge.value = "43201";
  expect(Object.keys(parsePolicy(draft).errors)).toEqual([
    "idleSeconds",
    "defaultMaxAge",
  ]);
});
it("ポリシーだけを変更でき、入力エラーの後も設定値が残る", async () => {
  const user = userEvent.setup();
  const confirm = vi.fn();
  render(
    <AppForm
      target={app}
      snapshot={{ revision: 2, apps: [app] }}
      failed={false}
      onConfirm={confirm}
      cancel={vi.fn()}
    />,
  );
  const idle = screen.getByRole("textbox", { name: "アプリの無操作期限" });
  const absolute = screen.getByRole("textbox", { name: "アプリの絶対期限" });
  expect(absolute.hasAttribute("disabled")).toBe(true);
  const submit = screen.getByRole("button", { name: "変更を確認" });
  await user.type(idle, "73");
  await user.click(submit);
  expect(confirm).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(idle);
  await user.clear(idle);
  await user.type(idle, "2");
  await user.type(absolute, "24");
  await user.selectOptions(
    screen.getByRole("combobox", { name: "短期セッション終了後の継続利用" }),
    "false",
  );
  await user.type(
    screen.getByRole("textbox", { name: "再認証までの経過時間（既定値）" }),
    "0",
  );
  await user.click(submit);
  expect(confirm.mock.calls[0]?.[0]).toMatchObject({
    method: "PATCH",
    fields: {
      browserContinuation: false,
      sessionPolicy: { idleSeconds: 7200, absoluteSeconds: 86400 },
      defaultMaxAge: 0,
    },
  });
});
it("解除はnullを送り、応答に旧設定が残れば保存成功としない", async () => {
  const target = {
    ...app,
    browserContinuation: true,
    sessionPolicy: { idleSeconds: 10 },
    defaultMaxAge: 0,
  };
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        csrfToken: "A".repeat(43),
        expiresAt: Date.now() + 60000,
      }),
    )
    .mockResolvedValueOnce(Response.json({ app: { ...target, version: 3 } }));
  vi.stubGlobal("fetch", request);
  expect(
    await write(
      { method: "PATCH", target, fields: app },
      new AbortController().signal,
    ),
  ).toEqual({ kind: "unknown" });
  const body = request.mock.calls[1]?.[1]?.body;
  if (typeof body !== "string") {
    throw new Error("missing PATCH body");
  }
  expect(JSON.parse(body)).toMatchObject({
    browserContinuation: null,
    sessionPolicy: null,
    defaultMaxAge: null,
  });
});

it("補足説明をタッチで開き、外側の操作で閉じる", async () => {
  const user = userEvent.setup();
  render(
    <AppForm
      target={app}
      snapshot={{ revision: 2, apps: [app] }}
      failed={false}
      onConfirm={vi.fn()}
      cancel={vi.fn()}
    />,
  );
  const button = screen.getByRole("button", {
    name: /アプリの無操作期限.*説明/u,
  });
  expect(screen.queryByRole("note")).toBeNull();
  await user.pointer({ keys: "[TouchA]", target: button });
  expect((await screen.findByRole("note")).textContent).toContain("72時間");
  await user.pointer({
    keys: "[TouchA]",
    target: screen.getByRole("textbox", { name: "アプリの無操作期限" }),
  });
  expect(screen.queryByRole("note")).toBeNull();
});

it("戻り先ごとに同じ説明を開けて入力欄とボタンを区別できる", async () => {
  const user = userEvent.setup();
  render(
    <AppForm
      target={app}
      snapshot={{ revision: 2, apps: [app] }}
      failed={false}
      onConfirm={vi.fn()}
      cancel={vi.fn()}
    />,
  );
  for (const name of [
    "ログイン後の戻り先（Redirect URI）",
    "ログアウト後の戻り先",
  ]) {
    const field = screen.getByRole("textbox", { name });
    const button = screen.getByRole("button", { name: name + "の説明" });
    await user.pointer({ keys: "[TouchA]", target: button });
    expect((await screen.findByRole("note")).textContent).toContain("1行に1件");
    await user.pointer({ keys: "[TouchA]", target: field });
    expect(screen.queryByRole("note")).toBeNull();
  }
});
