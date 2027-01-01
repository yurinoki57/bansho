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
import { AdminPage } from "../src/features/admin-shell/AdminPage";
import { deleteUser } from "../src/features/admin-users/delete-api";
const ID = "11111111-1111-4111-8111-111111111111";
const USER = {
  id: ID,
  userId: "fixture-one",
  displayName: "架空利用者",
  version: 1,
};
const TOKEN = "A".repeat(43);
function error(status: number, code: string): Response {
  return Response.json({ error: { code } }, { status });
}
function setup(): ReturnType<typeof render> & {
  target: Mock<() => Promise<Response>>;
  remove: Mock<() => Promise<Response>>;
  list: Mock<() => Promise<Response>>;
  prepare: Mock<() => Promise<Response>>;
  fetcher: Mock<typeof fetch>;
} {
  const target = vi
    .fn<() => Promise<Response>>()
    .mockImplementation(() => Promise.resolve(Response.json({ user: USER })));
  const remove = vi
    .fn<() => Promise<Response>>()
    .mockImplementation(() =>
      Promise.resolve(new Response(null, { status: 204 })),
    );
  const list = vi
    .fn<() => Promise<Response>>()
    .mockImplementation(() =>
      Promise.resolve(Response.json({ users: [USER] })),
    );
  const prepare = vi
    .fn<() => Promise<Response>>()
    .mockImplementation(() =>
      Promise.resolve(
        Response.json({ csrfToken: TOKEN, expiresAt: Date.now() + 600000 }),
      ),
    );
  const fetcher = vi.fn<typeof fetch>().mockImplementation((path, options) => {
    if (path === "/api/admin/session") {
      return Promise.resolve(
        Response.json({ authenticated: true, kind: "admin" }),
      );
    }
    if (path === "/api/admin/action-token") {
      return prepare();
    }
    if (path === `/api/admin/users/${ID}`) {
      return options?.method === "DELETE" ? remove() : target();
    }
    return list();
  });
  vi.stubGlobal("fetch", fetcher);
  const view = render(
    <AdminPage setHidden={vi.fn()} navigate={vi.fn()} retry={vi.fn()} />,
  );
  return { ...view, target, remove, list, prepare, fetcher };
}
async function open(): Promise<void> {
  await screen.findByText("1人");
  fireEvent.click(screen.getByRole("button", { name: "削除" }));
  await screen.findByRole("button", { name: "削除する" });
}
function remove(): void {
  fireEvent.click(screen.getByRole("button", { name: /削除する|削除中/u }));
}
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it("loads current target before showing confirmation and cancels to the original row", async () => {
  const api = setup();
  await screen.findByText("1人");
  let resolve: ((r: Response) => void) | undefined;
  api.target.mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  fireEvent.click(screen.getByRole("button", { name: "削除" }));
  expect(screen.queryByText(USER.userId)).toBeNull();
  expect(screen.queryByText("管理ユーザーでログイン中")).toBeNull();
  await act(async () => {
    resolve?.(Response.json({ user: USER }));
    await Promise.resolve();
  });
  await screen.findByRole("button", { name: "削除する" });
  expect(screen.getByText(USER.userId)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "削除" })).toBe(
      document.activeElement,
    );
  });
  expect(api.remove).not.toHaveBeenCalled();
});
it("returns from the dialog with Escape without sending a deletion", async () => {
  const api = setup();
  await open();
  const dialog = await screen.findByRole("dialog", {
    name: "一般ユーザーを削除",
  });
  fireEvent.keyDown(dialog, { key: "Escape" });
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "削除" })).toBe(
      document.activeElement,
    );
  });
  expect(api.remove).not.toHaveBeenCalled();
});
it("sends immutable UUID/version/CSRF once and returns the last user's deletion to an empty list", async () => {
  const api = setup();
  await open();
  let resolve: ((r: Response) => void) | undefined;
  api.remove.mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  remove();
  remove();
  expect(api.remove).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "キャンセル" })).toHaveProperty(
    "disabled",
    true,
  );
  api.list.mockResolvedValue(Response.json({ users: [] }));
  await act(async () => {
    resolve?.(new Response(null, { status: 204 }));
    await Promise.resolve();
  });
  await screen.findByText("0人");
  await screen.findByText("fixture-one（架空利用者）を削除しました。");
  expect(document.activeElement).toBe(
    screen.getByRole("heading", { name: "一般ユーザー" }),
  );
  const call = api.fetcher.mock.calls.find(([, o]) => o?.method === "DELETE");
  expect(call?.[0]).toBe(`/api/admin/users/${ID}`);
  expect(call?.[1]?.body).toBe(JSON.stringify({ expectedVersion: 1 }));
  expect(call?.[1]?.headers).toEqual({
    "Content-Type": "application/json",
    "X-CSRF-Token": TOKEN,
  });
});
it.each([
  [409, "VERSION_CONFLICT", "現在値を確認する"],
  [403, "INVALID_REQUEST", "削除確認を開き直す"],
  [400, "INVALID_INPUT", "削除確認を開き直す"],
] as const)(
  "reconfirms latest target before a new explicit delete after %s %s",
  async (status, code, action) => {
    const api = setup();
    await open();
    api.remove.mockResolvedValueOnce(error(status, code));
    remove();
    await screen.findByRole("button", { name: action });
    expect(screen.getByRole("button", { name: "削除する" })).toHaveProperty(
      "disabled",
      true,
    );
    api.target.mockResolvedValue(
      Response.json({
        user: { ...USER, displayName: "別操作の現在値", version: 5 },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: action }));
    await screen.findByText("別操作の現在値");
    expect(api.remove).toHaveBeenCalledTimes(1);
    expect(api.prepare).toHaveBeenCalledTimes(2);
    remove();
    await waitFor(() => {
      expect(api.remove).toHaveBeenCalledTimes(2);
    });
    const calls = api.fetcher.mock.calls.filter(
      ([, o]) => o?.method === "DELETE",
    );
    expect(calls[1]?.[1]?.body).toBe(JSON.stringify({ expectedVersion: 5 }));
  },
);
it("does not infer success from a missing target after an unknown delete", async () => {
  const api = setup();
  await open();
  api.remove.mockResolvedValue(error(503, "RESULT_UNKNOWN"));
  remove();
  await screen.findByRole("button", { name: "現在の対象を確認する" });
  api.target.mockResolvedValue(error(404, "USER_NOT_FOUND"));
  fireEvent.click(screen.getByRole("button", { name: "現在の対象を確認する" }));
  await screen.findByText("対象の一般ユーザーは見つかりません");
  expect(screen.queryByText(/を削除しました/u)).toBeNull();
  expect(api.remove).toHaveBeenCalledTimes(1);
  expect(api.prepare).toHaveBeenCalledTimes(1);
});
it("keeps current-state recovery read-only through a failed retry and requires reopening before deletion", async () => {
  const api = setup();
  await open();
  api.remove.mockRejectedValue(new Error("fictional lost response"));
  remove();
  await screen.findByRole("button", { name: "現在の対象を確認する" });
  api.target.mockRejectedValueOnce(new Error("fictional read loss"));
  fireEvent.click(screen.getByRole("button", { name: "現在の対象を確認する" }));
  await screen.findByRole("heading", {
    name: "対象の現在値を取得できませんでした",
  });
  fireEvent.click(screen.getByRole("button", { name: "もう一度確認する" }));
  await screen.findByRole("heading", { name: "現在の対象を確認" });
  expect(api.prepare).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: "削除する" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "削除確認を開き直す" }));
  await screen.findByRole("button", { name: "削除する" });
  expect(api.prepare).toHaveBeenCalledTimes(2);
  expect(api.remove).toHaveBeenCalledTimes(1);
});
it.each([
  [401, "NOT_AUTHENTICATED"],
  [401, "SESSION_EXPIRED"],
  [503, "AUTH_UNAVAILABLE"],
] as const)(
  "hides confirmation and login badge after %s %s",
  async (status, code) => {
    const api = setup();
    await open();
    api.remove.mockResolvedValue(error(status, code));
    remove();
    await screen.findByRole("heading", {
      name:
        status === 401
          ? "管理ログイン画面に移動しています…"
          : "管理認証を確認できませんでした",
    });
    expect(screen.queryByText(USER.userId)).toBeNull();
    expect(screen.queryByText("管理ユーザーでログイン中")).toBeNull();
    expect(screen.queryByRole("button", { name: "削除する" })).toBeNull();
  },
);
it("retries only list acquisition after confirmed deletion", async () => {
  const api = setup();
  await open();
  api.list.mockRejectedValueOnce(new Error("fictional list failure"));
  remove();
  await screen.findByText("削除は完了しましたが、一覧を取得できませんでした");
  api.list.mockResolvedValue(Response.json({ users: [] }));
  fireEvent.click(screen.getByRole("button", { name: "一覧を再取得する" }));
  await screen.findByText("0人");
  expect(api.remove).toHaveBeenCalledTimes(1);
});
it("focuses list heading when the canceled row is no longer present", async () => {
  const api = setup();
  await open();
  api.list.mockResolvedValue(Response.json({ users: [] }));
  fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
  await screen.findByText("0人");
  expect(screen.getByRole("heading", { name: "一般ユーザー", level: 1 })).toBe(
    document.activeElement,
  );
});
it("does not request proof or delete when the current target read fails", async () => {
  const api = setup();
  await screen.findByText("1人");
  api.target.mockRejectedValue(new Error("fictional unavailable read"));
  fireEvent.click(screen.getByRole("button", { name: "削除" }));
  await screen.findByRole("heading", {
    name: "対象の現在値を取得できませんでした",
  });
  expect(api.prepare).not.toHaveBeenCalled();
  expect(api.remove).not.toHaveBeenCalled();
});
it("expires a local proof without sending DELETE", async () => {
  const api = setup();
  await open();
  vi.useFakeTimers();
  vi.setSystemTime(Date.now() + 600001);
  remove();
  expect(api.remove).not.toHaveBeenCalled();
  expect(
    screen.getByRole("button", { name: "削除確認を開き直す" }),
  ).toBeTruthy();
});
it("times out a delete without replay and ignores its late success", async () => {
  const api = setup();
  await open();
  vi.useFakeTimers();
  let resolve: ((r: Response) => void) | undefined;
  api.remove.mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  remove();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15001);
  });
  expect(
    screen.getByRole("button", { name: "現在の対象を確認する" }),
  ).toBeTruthy();
  await act(async () => {
    resolve?.(new Response(null, { status: 204 }));
    await Promise.resolve();
  });
  expect(screen.queryByText(/を削除しました/u)).toBeNull();
  expect(api.remove).toHaveBeenCalledTimes(1);
});
it("ignores stale delete responses across persisted navigation", async () => {
  const api = setup();
  await open();
  let resolve: ((r: Response) => void) | undefined;
  api.remove.mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  remove();
  await act(async () => {
    window.dispatchEvent(
      new PageTransitionEvent("pagehide", { persisted: true }),
    );
    window.dispatchEvent(
      new PageTransitionEvent("pageshow", { persisted: true }),
    );
    await Promise.resolve();
  });
  await screen.findByText("1人");
  await act(async () => {
    resolve?.(new Response(null, { status: 204 }));
    await Promise.resolve();
  });
  expect(screen.queryByText(/を削除しました/u)).toBeNull();
});
it.each([
  (): Response => Response.json({ deleted: true }),
  (): Response => new Response("not JSON", { status: 503 }),
  (): Response =>
    Response.json(
      { error: { code: "RESULT_UNKNOWN", sql: "no exposure" } },
      { status: 503 },
    ),
  (): Response =>
    Response.json({ error: { code: "VERSION_CONFLICT" } }, { status: 200 }),
])("rejects unconfirmed deletion response", async (response) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response()));
  expect(await deleteUser(USER, TOKEN, new AbortController().signal)).toEqual({
    kind: "unknown",
  });
});
