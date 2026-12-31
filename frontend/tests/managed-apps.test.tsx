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
