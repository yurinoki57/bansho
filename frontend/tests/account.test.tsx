import { expect, it, vi, afterEach } from "vitest";
import {
  cleanup,
  render,
  screen,
  fireEvent,
  within,
} from "@testing-library/react";
import { AccountPage } from "../src/features/account/AccountPage";
import { readInitialPage } from "../src/bootstrap";
afterEach(cleanup);
it("shows only this account, without admin actions or tabs", () => {
  const initial = {
    page: "account",
    section: "home" as const,
    version: "1",
    csrfToken: "A".repeat(43),
    operationId: "11111111-1111-4111-8111-111111111111",
    logoutToken: "A".repeat(43),
    userId: "sample",
    displayName: "山田 花子",
  };
  expect(readInitialPage(initial)).toEqual(initial);
  expect(readInitialPage({ ...initial, userId: "" })).toBeUndefined();
  const reload = vi.fn();
  render(<AccountPage initial={initial} reload={reload} />);
  expect(screen.getByText(initial.displayName)).toBeTruthy();
  expect(screen.queryByText("管理コンソール")).toBeNull();
  expect(
    screen.getByRole("link", { name: /プロフィール/u }).getAttribute("href"),
  ).toBe("/account/profile");
  fireEvent(window, new PageTransitionEvent("pageshow", { persisted: true }));
  expect(reload).toHaveBeenCalledTimes(1);
});
it("shows only the logout scope and sends the existing proof only on confirmation", async () => {
  const operationId = "11111111-1111-4111-8111-111111111111",
    logoutToken = "A".repeat(43);
  const send = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(Response.json({ kind: "ended" }));
  try {
    render(
      <AccountPage
        initial={{
          section: "home",
          userId: "sample",
          displayName: "例",
          version: "1",
          csrfToken: "B".repeat(43),
          operationId,
          logoutToken,
        }}
        reload={vi.fn()}
      />,
    );
    const trigger = screen.getByRole("button", { name: "ログアウト" });
    fireEvent.click(trigger);
    const dialog = await screen.findByRole("dialog", {
      name: "ログアウトしますか？",
      description: "このブラウザーの番所と連携アプリからログアウトします。",
    });
    expect(dialog.textContent).toBe(
      "ログアウトしますか？このブラウザーの番所と連携アプリからログアウトします。キャンセルログアウト",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "キャンセル" }));
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    const reopened = await screen.findByRole("dialog");
    fireEvent.click(
      within(reopened).getByRole("button", { name: "ログアウト" }),
    );
    await screen.findByText("ログアウトしました");
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      "/account/logout",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ operationId, csrfToken: logoutToken }),
      }),
    );
  } finally {
    send.mockRestore();
  }
});
it("keeps the ID read only and reports invalid names before submitting", () => {
  render(
    <AccountPage
      initial={{
        section: "profile",
        userId: "sample",
        displayName: "例",
        version: "1",
        csrfToken: "A".repeat(43),
        operationId: "11111111-1111-4111-8111-111111111111",
        logoutToken: "A".repeat(43),
      }}
      reload={vi.fn()}
    />,
  );
  expect(screen.getByLabelText("ユーザーID").hasAttribute("readonly")).toBe(
    true,
  );
  fireEvent.change(screen.getByLabelText("表示名"), { target: { value: " " } });
  fireEvent.click(screen.getByText("保存"));
  expect(screen.getByText("1〜100文字で入力してください。")).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByLabelText("表示名"));
});
it("requires matching new passwords before submitting", () => {
  render(
    <AccountPage
      initial={{
        section: "password",
        userId: "sample",
        displayName: "例",
        version: "1",
        csrfToken: "A".repeat(43),
        operationId: "11111111-1111-4111-8111-111111111111",
        logoutToken: "A".repeat(43),
      }}
      reload={vi.fn()}
    />,
  );
  for (const label of ["現在のパスワード", "新しいパスワード"]) {
    fireEvent.change(screen.getByLabelText(label), {
      target: { value: "fictional-example-value" },
    });
  }
  fireEvent.click(screen.getByText("パスワードを変更"));
  expect(screen.getByText("新しいパスワードが一致しません。")).toBeTruthy();
});

it("does not accept an unconfirmed response as a logout receipt", async () => {
  const { submit } = await import("../src/features/account/api");
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ kind: "unknown" }))
    .mockResolvedValueOnce(Response.json({ kind: "ended" }));
  vi.stubGlobal("fetch", request);
  try {
    const signal = new AbortController().signal;
    expect(await submit("/account/logout", {}, signal)).toEqual({
      kind: "uncertain",
    });
    expect(await submit("/account/logout/status", {}, signal)).toEqual({
      kind: "ended",
    });
    expect(request.mock.calls.map((call) => call[0])).toEqual([
      "/account/logout",
      "/account/logout/status",
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});
it("uses field help, clears credentials and posts only the displayed challenge", async () => {
  const initial = {
    section: "email" as const,
    userId: "sample",
    displayName: "例",
    version: "1",
    csrfToken: "A".repeat(43),
    operationId: crypto.randomUUID(),
    logoutToken: "A".repeat(43),
  };
  const reload = vi.fn();
  const post = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ kind: "pending" }))
    .mockResolvedValueOnce(
      Response.json({ error: { code: "WRONG_CODE" } }, { status: 400 }),
    );
  try {
    const first = render(<AccountPage initial={initial} reload={reload} />);
    expect(
      screen.getByRole("button", { name: "メールアドレスの説明" }),
    ).toBeTruthy();
    const email = "sample@example.test";
    fireEvent.change(screen.getByLabelText("メールアドレス"), {
      target: { value: email },
    });
    fireEvent.change(screen.getByLabelText("現在のパスワード"), {
      target: { value: "fictional-user-flow-password" },
    });
    fireEvent.click(screen.getByText("確認コードを送信"));
    await vi.waitFor(() => {
      expect(reload).toHaveBeenCalledOnce();
    });
    expect(
      screen.getByLabelText<HTMLInputElement>("現在のパスワード").value,
    ).toBe("");
    first.unmount();
    const emailRequest = crypto.randomUUID();
    render(
      <AccountPage
        initial={{ ...initial, email, emailRequest }}
        reload={reload}
      />,
    );
    fireEvent.change(screen.getByLabelText("確認コード（8桁）"), {
      target: { value: "01234567" },
    });
    fireEvent.click(screen.getByText("登録を確定"));
    expect(await screen.findByText(/コードが違います/u)).toBeTruthy();
    expect(post.mock.calls[1]?.[1]?.body).toBe(
      JSON.stringify({
        requestId: emailRequest,
        code: "01234567",
        csrfToken: initial.csrfToken,
        version: 1,
      }),
    );
  } finally {
    post.mockRestore();
  }
});
