import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AdminPage } from "../src/features/admin-shell/AdminPage";
import { fetchUsers } from "../src/features/admin-users/api";
const id = "22222222-2222-4222-8222-222222222222";
const user = {
  id,
  userId: "fixture-user",
  displayName: "架空の利用者",
  version: 1,
};
const valid = (): Response => Response.json({ users: [user] });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
it("loads the API list, displays public fields safely and exposes create, edit and delete", async () => {
  let complete: ((response: Response) => void) | undefined;
  const fetcher = vi.fn<typeof fetch>().mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  vi.stubGlobal("fetch", fetcher);
  render(<AdminPage setHidden={vi.fn()} navigate={vi.fn()} retry={vi.fn()} />);
  expect(screen.getByText("件数を確認できません")).toBeTruthy();
  expect(screen.queryByText("0人")).toBeNull();
  expect(screen.queryByRole("table")).toBeNull();
  complete?.(
    Response.json({
      users: [{ ...user, displayName: '<img src=x onerror="alert(1)">' }],
    }),
  );
  expect(
    await screen.findByText('<img src=x onerror="alert(1)">'),
  ).toBeTruthy();
  expect(document.querySelector("img")).toBeNull();
  expect(screen.getByText("1人")).toBeTruthy();
  expect(screen.getByRole("button", { name: "編集" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "削除" })).toBeTruthy();
  expect(document.activeElement).toBe(
    screen.getByRole("heading", { name: "一般ユーザー" }),
  );
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(
    "/api/admin/users",
    expect.objectContaining({
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error",
    }),
  );
});
it("distinguishes a verified empty list from pending and failed requests", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>().mockResolvedValue(Response.json({ users: [] })),
  );
  render(<AdminPage setHidden={vi.fn()} navigate={vi.fn()} retry={vi.fn()} />);
  await screen.findByRole("heading", { name: "一般ユーザーはまだいません" });
  expect(screen.getByText("0人")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "編集" })).toBeNull();
  expect(screen.queryByRole("button", { name: "削除" })).toBeNull();
});
it("retries a failed list using the keyboard and focuses the returned heading", async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new Error("fictional network failure"))
    .mockResolvedValueOnce(valid());
  vi.stubGlobal("fetch", request);
  render(<AdminPage setHidden={vi.fn()} navigate={vi.fn()} retry={vi.fn()} />);
  await screen.findByText("一覧を取得できませんでした");
  expect(screen.queryByText("0人")).toBeNull();
  const keyboard = userEvent.setup();
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "もう一度試す" }),
  );
  await keyboard.keyboard("{Enter}");
  await screen.findByText(user.displayName);
  expect(request).toHaveBeenCalledTimes(2);
  expect(document.activeElement).toBe(
    screen.getByRole("heading", { name: "一般ユーザー" }),
  );
});
it.each(["NOT_AUTHENTICATED", "SESSION_EXPIRED"])(
  "hides administrative content and asks for login after %s",
  async (code) => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(Response.json({ error: { code } }, { status: 401 })),
    );
    const navigate = vi.fn();
    render(
      <AdminPage setHidden={vi.fn()} navigate={navigate} retry={vi.fn()} />,
    );
    await screen.findByRole("heading", {
      name: "管理ログイン画面に移動しています…",
    });
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("管理ユーザーでログイン中")).toBeNull();
    expect(navigate).toHaveBeenCalledExactlyOnceWith(
      code === "SESSION_EXPIRED"
        ? "/admin/login?reason=expired"
        : "/admin/login",
    );
  },
);
it("keeps account content hidden during authentication failure and confirmation retry", async () => {
  let complete: ((response: Response) => void) | undefined;
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({ error: { code: "AUTH_UNAVAILABLE" } }, { status: 503 }),
    )
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
  vi.stubGlobal("fetch", request);
  render(<AdminPage setHidden={vi.fn()} navigate={vi.fn()} retry={vi.fn()} />);
  await screen.findByRole("heading", {
    name: "管理認証を確認できませんでした",
  });
  expect(screen.queryByText("管理ユーザーでログイン中")).toBeNull();
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "もう一度確認する" }));
  await screen.findByRole("heading", { name: "管理認証を確認しています…" });
  expect(screen.queryByText("管理ユーザーでログイン中")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
  complete?.(valid());
  await screen.findByText(user.displayName);
  expect(screen.getByText("管理ユーザーでログイン中")).toBeTruthy();
});
it("refreshes cached list data even when the session response is batched with checking", async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockImplementation((input): Promise<Response> =>
      Promise.resolve(
        input === "/api/admin/session"
          ? Response.json({ authenticated: true, kind: "admin" })
          : valid(),
      ),
    );
  vi.stubGlobal("fetch", request);
  const root = document.createElement("div");
  document.body.append(root);
  const setHidden = (hidden: boolean): void => {
    root.toggleAttribute("hidden", hidden);
  };
  const view = render(
    <AdminPage setHidden={setHidden} navigate={vi.fn()} retry={vi.fn()} />,
    { container: root },
  );
  await screen.findByText(user.displayName);
  await act(async () => {
    window.dispatchEvent(
      new PageTransitionEvent("pagehide", { persisted: true }),
    );
    expect(root.hidden).toBe(true);
    window.dispatchEvent(
      new PageTransitionEvent("pageshow", { persisted: true }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await screen.findByText(user.displayName);
  expect(root.hidden).toBe(false);
  expect(
    request.mock.calls.filter(([path]) => path === "/api/admin/users"),
  ).toHaveLength(2);
  expect(
    request.mock.calls.filter(([path]) => path === "/api/admin/session"),
  ).toHaveLength(1);
  view.unmount();
  root.remove();
});
it("does not let a late pre-navigation list response replace the refreshed data", async () => {
  let old: ((response: Response) => void) | undefined;
  let lists = 0;
  const request = vi
    .fn<typeof fetch>()
    .mockImplementation((input): Promise<Response> => {
      if (input === "/api/admin/session") {
        return Promise.resolve(
          Response.json({ authenticated: true, kind: "admin" }),
        );
      }
      lists++;
      return lists === 1
        ? new Promise((resolve) => {
            old = resolve;
          })
        : Promise.resolve(valid());
    });
  vi.stubGlobal("fetch", request);
  render(<AdminPage setHidden={vi.fn()} navigate={vi.fn()} retry={vi.fn()} />);
  act(() => {
    window.dispatchEvent(
      new PageTransitionEvent("pagehide", { persisted: true }),
    );
    window.dispatchEvent(
      new PageTransitionEvent("pageshow", { persisted: true }),
    );
  });
  await screen.findByText(user.displayName);
  await act(async () => {
    old?.(Response.json({ users: [{ ...user, displayName: "古い表示" }] }));
    await Promise.resolve();
  });
  expect(screen.queryByText("古い表示")).toBeNull();
  expect(screen.getByText(user.displayName)).toBeTruthy();
});
it("times out a stalled list and aborts the request without exposing a stale count", async () => {
  vi.useFakeTimers();
  let signal: AbortSignal | null | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>().mockImplementation((_input, init) => {
      signal = init?.signal;
      return new Promise(() => {});
    }),
  );
  render(<AdminPage setHidden={vi.fn()} navigate={vi.fn()} retry={vi.fn()} />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15000);
  });
  expect(signal?.aborted).toBe(true);
  expect(
    screen.getByRole("heading", { name: "管理認証を確認できませんでした" }),
  ).toBeTruthy();
  expect(screen.queryByText("0人")).toBeNull();
});
it.each([
  [200, { users: [{ ...user, version: 0 }] }],
  [200, { users: [{ ...user, password_record: "must-not-cross" }] }],
  [200, { users: [{ ...user, userId: "Uppercase" }] }],
  [200, { users: [{ ...user, displayName: " bad trim " }] }],
  [200, { users: [user, user] }],
  [
    200,
    {
      users: [
        { ...user, userId: "z-last" },
        {
          ...user,
          id: "33333333-3333-4333-8333-333333333333",
          userId: "a-first",
        },
      ],
    },
  ],
  [200, { users: [], extra: true }],
  [401, { error: { code: "AUTH_UNAVAILABLE" } }],
  [503, { error: { code: "SESSION_EXPIRED" } }],
  [200, { authenticated: true, kind: "user" }],
])("rejects invalid list response %i %j", async (status, body) => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>().mockResolvedValue(Response.json(body, { status })),
  );
  expect(await fetchUsers(new AbortController().signal)).toEqual({
    kind: "invalid-response",
  });
});
it("rejects HTML and malformed JSON instead of showing an empty list", async () => {
  for (const response of [
    new Response("<h1>login</h1>", {
      headers: { "Content-Type": "text/html" },
    }),
    new Response("{", { headers: { "Content-Type": "application/json" } }),
  ]) {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(response));
    expect(await fetchUsers(new AbortController().signal)).toEqual({
      kind: "invalid-response",
    });
  }
});

it("returns cancelled logout focus after the asynchronous list load and consumes the history marker", async () => {
  window.history.replaceState(null, "", "/admin#admin-logout-entry");
  let complete: ((response: Response) => void) | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>().mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    ),
  );
  try {
    render(
      <AdminPage setHidden={vi.fn()} navigate={vi.fn()} retry={vi.fn()} />,
    );
    await act(async () => {
      complete?.(Response.json({ users: [] }));
      await Promise.resolve();
    });
    await screen.findByText("0人");
    expect(document.activeElement).toBe(
      screen.getByRole("link", { name: "ログアウト" }),
    );
    expect(window.location.hash).toBe("");
  } finally {
    window.history.replaceState(null, "", "/");
  }
});
