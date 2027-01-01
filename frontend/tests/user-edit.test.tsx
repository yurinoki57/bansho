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
import { updateUser } from "../src/features/admin-users/edit-api";
import { fetchTarget } from "../src/features/admin-users/target-api";
const ID = "11111111-1111-4111-8111-111111111111";
const USER = {
  id: ID,
  userId: "fixture-one",
  displayName: "架空利用者",
  version: 1,
};
const UPDATED = {
  ...USER,
  userId: "fixture-edited",
  displayName: "編集した表示名",
  version: 2,
};
const TOKEN = "A".repeat(43);
function error(status: number, code: string): Response {
  return Response.json({ error: { code } }, { status });
}
function setup(): ReturnType<typeof render> & {
  target: Mock<() => Promise<Response>>;
  patch: Mock<() => Promise<Response>>;
  list: Mock<() => Promise<Response>>;
  prepare: Mock<() => Promise<Response>>;
  fetcher: Mock<typeof fetch>;
  navigate: Mock;
} {
  const target = vi
    .fn<() => Promise<Response>>()
    .mockImplementation(() => Promise.resolve(Response.json({ user: USER })));
  const patch = vi
    .fn<() => Promise<Response>>()
    .mockImplementation(() =>
      Promise.resolve(Response.json({ user: UPDATED })),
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
      return options?.method === "PATCH" ? patch() : target();
    }
    return list();
  });
  vi.stubGlobal("fetch", fetcher);
  const navigate = vi.fn();
  const view = render(
    <AdminPage setHidden={vi.fn()} navigate={navigate} retry={vi.fn()} />,
  );
  return { ...view, target, patch, list, prepare, fetcher, navigate };
}
async function open(): Promise<void> {
  await screen.findByText("1人");
  fireEvent.click(screen.getByRole("button", { name: "編集" }));
  await screen.findByLabelText("ユーザーID", { exact: true });
}
function fill(): void {
  fireEvent.change(screen.getByLabelText("ユーザーID", { exact: true }), {
    target: { value: "Fixture-Edited" },
  });
  fireEvent.change(screen.getByLabelText("表示名", { exact: true }), {
    target: { value: " 編集した表示名 " },
  });
}
function save(): void {
  const form = screen
    .getByRole("button", { name: /保存する|保存中/u })
    .closest("form");
  if (!form) {
    throw new Error("form missing");
  }
  fireEvent.submit(form);
}
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it("loads current UUID, omits password, validates and cancels back to the selected row", async () => {
  const api = setup();
  await open();
  expect(screen.queryByLabelText("パスワード")).toBeNull();
  expect(screen.getByLabelText("ユーザーID", { exact: true })).toHaveProperty(
    "value",
    USER.userId,
  );
  fireEvent.change(screen.getByLabelText("ユーザーID", { exact: true }), {
    target: { value: "ab" },
  });
  save();
  expect(api.patch).not.toHaveBeenCalled();
  expect(screen.getByLabelText("ユーザーID", { exact: true })).toBe(
    document.activeElement,
  );
  fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "編集" })).toBe(
      document.activeElement,
    );
  });
});
it("posts exactly once with immutable ID, version and CSRF then refetches list and focuses success", async () => {
  const api = setup();
  await open();
  fill();
  let resolve: ((value: Response) => void) | undefined;
  api.patch.mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  save();
  save();
  expect(api.patch).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "キャンセル" })).toHaveProperty(
    "disabled",
    true,
  );
  api.list.mockResolvedValue(Response.json({ users: [UPDATED] }));
  await act(async () => {
    resolve?.(Response.json({ user: UPDATED }));
    await Promise.resolve();
  });
  await screen.findByText(
    "fixture-edited（編集した表示名）の変更を保存しました。",
  );
  expect(screen.getByText("1人")).not.toBeNull();
  expect(screen.getByRole("heading", { name: "一般ユーザー" })).toBe(
    document.activeElement,
  );
  const call = api.fetcher.mock.calls.find(([, o]) => o?.method === "PATCH");
  expect(call?.[0]).toBe(`/api/admin/users/${ID}`);
  expect(call?.[1]?.headers).toEqual({
    "Content-Type": "application/json",
    "X-CSRF-Token": TOKEN,
  });
  expect(call?.[1]?.body).toBe(
    JSON.stringify({
      userId: "Fixture-Edited",
      displayName: " 編集した表示名 ",
      expectedVersion: 1,
    }),
  );
});
it.each([true, false])(
  "compares a conflict without overwriting input, explicit keep=%s, then uses current version",
  async (keep) => {
    const api = setup();
    await open();
    fill();
    api.patch.mockResolvedValueOnce(error(409, "VERSION_CONFLICT"));
    save();
    await screen.findByRole("button", { name: "現在値を確認する" });
    api.target.mockResolvedValue(
      Response.json({
        user: { ...USER, displayName: "別操作の現在値", version: 5 },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "現在値を確認する" }));
    await screen.findByRole("heading", { name: "現在の内容を確認" });
    expect(screen.getByText("編集した表示名", { exact: true })).not.toBeNull();
    expect(screen.getByText("別操作の現在値", { exact: true })).not.toBeNull();
    expect(api.patch).toHaveBeenCalledTimes(1);
    fireEvent.click(
      screen.getByRole("button", {
        name: keep ? "入力を保持して編集を続ける" : "現在値を使って編集する",
      }),
    );
    expect(screen.getByLabelText("表示名", { exact: true })).toHaveProperty(
      "value",
      keep ? " 編集した表示名 " : "別操作の現在値",
    );
    expect(api.patch).toHaveBeenCalledTimes(1);
    save();
    await waitFor(() => {
      expect(api.patch).toHaveBeenCalledTimes(2);
    });
    const calls = api.fetcher.mock.calls.filter(
      ([, o]) => o?.method === "PATCH",
    );
    expect(calls[1]?.[1]?.body).toContain('"expectedVersion":5');
  },
);
it.each([
  [403, "INVALID_REQUEST", "編集画面を開き直す"],
  [503, "RESULT_UNKNOWN", "現在の対象を確認する"],
] as const)(
  "requires explicit recovery for %s %s",
  async (status, code, action) => {
    const api = setup();
    await open();
    fill();
    api.patch.mockResolvedValue(error(status, code));
    save();
    await screen.findByRole("button", { name: action });
    expect(screen.getByLabelText("ユーザーID", { exact: true })).toHaveProperty(
      "disabled",
      true,
    );
    fireEvent.click(screen.getByRole("button", { name: action }));
    await screen.findByRole("heading", {
      name: status === 403 ? "現在の内容を確認" : "現在の対象を確認",
    });
    expect(api.patch).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/の変更を保存しました/)).toBeNull();
    if (status === 503) {
      expect(
        screen.queryByRole("button", { name: "入力を保持して編集を続ける" }),
      ).toBeNull();
      expect(api.prepare).toHaveBeenCalledTimes(1);
    }
  },
);
it.each([
  [401, "SESSION_EXPIRED"],
  [401, "NOT_AUTHENTICATED"],
  [503, "AUTH_UNAVAILABLE"],
] as const)(
  "hides form and authenticated badge on %s %s",
  async (status, code) => {
    const api = setup();
    await open();
    api.patch.mockResolvedValue(error(status, code));
    save();
    await screen.findByRole("heading", {
      name:
        status === 401
          ? "管理ログイン画面に移動しています…"
          : "管理認証を確認できませんでした",
    });
    expect(screen.queryByLabelText("ユーザーID", { exact: true })).toBeNull();
    expect(screen.queryByText("管理ユーザーでログイン中")).toBeNull();
  },
);
it("does not treat vanished target as success or reuse a login ID", async () => {
  const api = setup();
  await open();
  api.patch.mockResolvedValue(error(404, "USER_NOT_FOUND"));
  save();
  await screen.findByText("対象の一般ユーザーは見つかりません");
  expect(screen.queryByText(/の変更を保存しました/)).toBeNull();
  expect(api.patch).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "一覧を確認する" }));
  await screen.findByText(/現在の一覧です/);
});
it("preserves duplicate input and focuses ID without changing version", async () => {
  const api = setup();
  await open();
  fill();
  api.patch.mockResolvedValue(error(409, "USER_ID_CONFLICT"));
  save();
  await screen.findByText(
    "このユーザーIDは既に使用されています。別のIDを入力してください。",
  );
  expect(screen.getByLabelText("ユーザーID", { exact: true })).toHaveProperty(
    "value",
    "Fixture-Edited",
  );
  expect(screen.getByLabelText("ユーザーID", { exact: true })).toBe(
    document.activeElement,
  );
});
it("retries list only after confirmed update and list failure", async () => {
  const api = setup();
  await open();
  fill();
  api.list.mockRejectedValue(new Error("fictional transport"));
  save();
  await screen.findByText("変更は完了しましたが、一覧を取得できませんでした");
  api.list.mockResolvedValue(Response.json({ users: [UPDATED] }));
  fireEvent.click(screen.getByRole("button", { name: "一覧を再取得する" }));
  await screen.findByText(UPDATED.userId, { exact: true });
  expect(api.patch).toHaveBeenCalledTimes(1);
});
it("times out an uncertain write and ignores a later success", async () => {
  const api = setup();
  await open();
  fill();
  vi.useFakeTimers();
  let resolve: ((v: Response) => void) | undefined;
  api.patch.mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  save();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15001);
  });
  expect(
    screen.getByRole("button", { name: "現在の対象を確認する" }),
  ).not.toBeNull();
  await act(async () => {
    resolve?.(Response.json({ user: UPDATED }));
    await Promise.resolve();
  });
  expect(screen.queryByText(/の変更を保存しました/)).toBeNull();
  expect(api.patch).toHaveBeenCalledTimes(1);
});
it("aborts a stale target on unmount and never displays it", async () => {
  const api = setup();
  await screen.findByText("1人");
  let resolve: ((v: Response) => void) | undefined;
  api.target.mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  fireEvent.click(screen.getByRole("button", { name: "編集" }));
  api.unmount();
  await act(async () => {
    resolve?.(Response.json({ user: USER }));
    await Promise.resolve();
  });
  expect(api.prepare).not.toHaveBeenCalled();
});
it("refuses locally expired proof before PATCH", async () => {
  const api = setup();
  await open();
  vi.useFakeTimers();
  vi.setSystemTime(Date.now() + 600001);
  save();
  expect(api.patch).not.toHaveBeenCalled();
  expect(
    screen.getByRole("button", { name: "編集画面を開き直す" }),
  ).not.toBeNull();
});
it.each([
  { ...UPDATED, id: "22222222-2222-4222-8222-222222222222" },
  { ...UPDATED, version: 1 },
  { ...UPDATED, password: "never-accept" },
  { ...UPDATED, userId: "wrong-user" },
  { ...UPDATED, displayName: "wrong" },
])("rejects untrusted update correspondence %j", async (user) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ user })));
  expect(
    await updateUser(
      USER,
      { userId: "Fixture-Edited", displayName: "編集した表示名" },
      TOKEN,
      new AbortController().signal,
    ),
  ).toEqual({ kind: "unknown" });
});
it("rejects wrong target UUID and malformed bodies", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        Response.json({ user: { ...USER, id: UPDATED.id + "x" } }),
      ),
  );
  expect(await fetchTarget(ID, new AbortController().signal)).toEqual({
    kind: "load-error",
  });
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response("not JSON", { status: 200 })),
  );
  expect(
    await updateUser(
      USER,
      { userId: "Fixture-Edited", displayName: "編集した表示名" },
      TOKEN,
      new AbortController().signal,
    ),
  ).toEqual({ kind: "unknown" });
});

it("keeps unknown-result read recovery separate even after a failed current read", async () => {
  const api = setup();
  await open();
  fill();
  api.patch.mockResolvedValue(error(503, "RESULT_UNKNOWN"));
  save();
  await screen.findByRole("button", { name: "現在の対象を確認する" });
  api.target.mockRejectedValueOnce(new Error("fictional read loss"));
  fireEvent.click(screen.getByRole("button", { name: "現在の対象を確認する" }));
  await screen.findByRole("heading", {
    name: "対象の現在値を取得できませんでした",
  });
  fireEvent.click(screen.getByRole("button", { name: "もう一度確認する" }));
  await screen.findByRole("heading", { name: "現在の対象を確認" });
  expect(api.patch).toHaveBeenCalledTimes(1);
  expect(api.prepare).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: "保存する" })).toBeNull();
});
