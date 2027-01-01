import { expect, it, vi, afterEach } from "vitest";
import {
  cleanup,
  render,
  screen,
  fireEvent,
  act,
} from "@testing-library/react";
import { ResetPage } from "../src/features/password-reset/ResetPage";
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const csrfToken = "A".repeat(43);
const fill = (label: string, value: string): void => {
  fireEvent.change(screen.getByLabelText(label, { selector: "input" }), {
    target: { value },
  });
};
const click = (name: string): void => {
  fireEvent.click(screen.getByRole("button", { name }));
};
function start(): void {
  render(<ResetPage csrfToken={csrfToken} />);
  fill("ユーザーID", "sample");
  click("確認コードを送信");
}
it("resends in place after 60 seconds with the rotated proof", async () => {
  vi.useFakeTimers();
  const next = "B".repeat(42) + "A";
  const fetch = vi.fn(() =>
    Promise.resolve(Response.json({ kind: "pending", csrfToken: next })),
  );
  vi.stubGlobal("fetch", fetch);
  start();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(screen.getByText("再送まであと60秒").closest("button")?.disabled).toBe(
    true,
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60000);
  });
  await act(async () => {
    click("確認コードを再送する");
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenLastCalledWith(
    "/password-reset/request",
    expect.objectContaining({
      body: JSON.stringify({ userId: "sample", csrfToken: next }),
    }),
  );
  expect(screen.getByText("再送まであと60秒")).toBeTruthy();
});
it.each([true, false])(
  "validates repeated password and guides login on completion or lost response %s",
  async (ok) => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ kind: "pending", csrfToken }))
      .mockResolvedValueOnce(Response.json({ kind: "verified", csrfToken }));
    if (ok) {
      fetch.mockResolvedValueOnce(Response.json({ kind: "done" }));
    } else {
      fetch.mockRejectedValueOnce(new Error("network"));
    }
    vi.stubGlobal("fetch", fetch);
    start();
    await screen.findByText("メールに記載された確認コードを入力してください。");
    fill("確認コード（8桁）", "12345678");
    click("コードを確認");
    await screen.findByText("パスワードを再設定");
    const password = "fictional-new-password";
    fill("新しいパスワード", password);
    click("パスワードを再設定");
    expect(screen.getByText("パスワードが一致しません。")).toBeTruthy();
    fill("新しいパスワード（確認）", password);
    click("パスワードを再設定");
    await screen.findByText(
      ok
        ? "新しいパスワードでログインしてください。"
        : "通信エラーが発生しました。新しいパスワードでログインをお試しください。",
    );
    expect(screen.getByRole("link").getAttribute("href")).toBe("/account");
    expect(fetch).toHaveBeenCalledTimes(3);
  },
);
it("guides retry on request failure", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network")));
  start();
  await screen.findByText("通信エラーが発生しました。もう一度お試しください。");
  expect(screen.getByText("申請に戻る").getAttribute("href")).toBe(
    "/password-reset",
  );
});
