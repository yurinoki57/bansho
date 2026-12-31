import type { Mock } from "vitest";
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { AdminLogoutPage } from "../src/features/admin-logout/AdminLogoutPage";
import { adminLogout } from "../src/features/admin-logout/api";
const operation = {
  operationId: "11111111-1111-4111-8111-111111111111",
  csrfToken: "A".repeat(43),
  userId: "fixture-admin",
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const error = (status: number, code: string): Response =>
  Response.json({ error: { code } }, { status });
function setup(): {
  fetcher: Mock<typeof fetch>;
  navigate: Mock;
  reload: Mock;
  setHidden: Mock;
} {
  const fetcher = vi.fn<typeof fetch>(),
    navigate = vi.fn(),
    reload = vi.fn(),
    setHidden = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  render(
    <AdminLogoutPage
      initial={{ kind: "ready", operation }}
      navigate={navigate}
      reload={reload}
      setHidden={setHidden}
    />,
  );
  return { fetcher, navigate, reload, setHidden };
}
it("shows the approved target, cancels without ending, and returns focus to the entry", async () => {
  const f = setup();
  expect(screen.getByText("fixture-admin")).toBeTruthy();
  expect(document.activeElement?.textContent).toBe("ログアウトしますか？");
  f.fetcher.mockResolvedValue(Response.json({ status: "cancelled" }));
  fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
  await waitFor(() => {
    expect(f.navigate).toHaveBeenCalledWith("/admin#admin-logout-entry");
  });
  expect(f.fetcher.mock.calls[0]?.[0]).toBe("/api/admin/logout/cancel");
  expect(f.fetcher).toHaveBeenCalledTimes(1);
});
it("prevents duplicate execution while pending and navigates only after validated completion", async () => {
  const f = setup();
  let resolve: ((r: Response) => void) | undefined;
  f.fetcher.mockReturnValue(
    new Promise((r) => {
      resolve = r;
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "ログアウト" }));
  expect(
    screen
      .getByRole("button", { name: "ログアウト中…" })
      .hasAttribute("disabled"),
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "ログアウト中…" }));
  expect(f.fetcher).toHaveBeenCalledTimes(1);
  await act(() => {
    resolve?.(Response.json({ status: "ended", next: "/admin/login" }));
    return Promise.resolve();
  });
  expect(f.navigate).toHaveBeenCalledWith("/admin/login");
});
it("does not resend an unknown logout, checks the same receipt, and asks again when still prepared", async () => {
  const f = setup();
  f.fetcher.mockRejectedValueOnce(new Error("lost"));
  fireEvent.click(screen.getByRole("button", { name: "ログアウト" }));
  await screen.findByRole("button", { name: "状態を確認" });
  expect(f.navigate).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "ログアウト" })).toBeNull();
  f.fetcher.mockResolvedValueOnce(Response.json({ status: "prepared" }));
  fireEvent.click(screen.getByRole("button", { name: "状態を確認" }));
  await screen.findByRole("button", { name: "ログアウト" });
  expect(f.fetcher.mock.calls[1]?.[0]).toBe("/api/admin/logout/status");
  expect(f.fetcher.mock.calls[0]?.[1]?.body).toBe(
    f.fetcher.mock.calls[1]?.[1]?.body,
  );
});
it("recovers an ended receipt without repeating the destructive request", async () => {
  const f = setup();
  f.fetcher.mockResolvedValueOnce(error(503, "LOGOUT_UNAVAILABLE"));
  fireEvent.click(screen.getByRole("button", { name: "ログアウト" }));
  await screen.findByRole("button", { name: "状態を確認" });
  f.fetcher.mockResolvedValueOnce(Response.json({ status: "ended" }));
  fireEvent.click(screen.getByRole("button", { name: "状態を確認" }));
  await waitFor(() => {
    expect(f.navigate).toHaveBeenCalledWith("/admin/login");
  });
  expect(f.fetcher).toHaveBeenCalledTimes(2);
});
it.each([
  [403, "LOGOUT_REQUEST_EXPIRED", "操作の有効期限が切れました"],
  [409, "LOGOUT_TARGET_CHANGED", "ログイン状態が変わりました"],
  [403, "INVALID_REQUEST", "ログアウトの要求を確認できません"],
])(
  "shows refusal %s %s without deleting another target",
  async (status, code, title) => {
    const f = setup();
    f.fetcher.mockResolvedValue(error(status, code));
    fireEvent.click(screen.getByRole("button", { name: "ログアウト" }));
    await screen.findByRole("heading", { name: title });
    expect(f.navigate).not.toHaveBeenCalled();
    expect(f.fetcher).toHaveBeenCalledTimes(1);
  },
);
it("hides history restoration, ignores the old result and requires an explicit status observation", async () => {
  const f = setup();
  let resolve: ((r: Response) => void) | undefined;
  f.fetcher.mockReturnValue(
    new Promise((r) => {
      resolve = r;
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "ログアウト" }));
  act(() => {
    window.dispatchEvent(
      new PageTransitionEvent("pagehide", { persisted: true }),
    );
    window.dispatchEvent(
      new PageTransitionEvent("pageshow", { persisted: true }),
    );
  });
  await screen.findByRole("button", { name: "状態を確認" });
  await act(() => {
    resolve?.(Response.json({ status: "ended", next: "/admin/login" }));
    return Promise.resolve();
  });
  expect(f.navigate).not.toHaveBeenCalled();
  expect(f.setHidden).toHaveBeenCalledWith(true);
  expect(f.setHidden).toHaveBeenCalledWith(false);
  expect(f.fetcher).toHaveBeenCalledTimes(1);
});
it.each([
  new Response("<h1>proxy</h1>", {
    status: 200,
    headers: { "Content-Type": "text/html" },
  }),
  Response.json({ status: "ended", next: "https://evil.example.invalid" }),
  Response.json({ status: "ended", next: "/admin/login", extra: true }),
  Response.json({ status: "prepared" }),
])("rejects incompatible success responses", async (reply) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply));
  expect(
    await adminLogout("end", operation, new AbortController().signal),
  ).toEqual({ kind: "unknown" });
});
