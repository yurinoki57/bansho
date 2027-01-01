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
import userEvent from "@testing-library/user-event";
import { AdminPage } from "../src/features/admin-shell/AdminPage";
import { createUser } from "../src/features/admin-users/create-api";
import { checkCreateInput } from "../src/features/admin-users/create-input";
import { prepareAction } from "../src/features/admin-users/action-api";
const TOKEN = "A".repeat(43);
const PASSWORD = "fictional-test-password";
const input = {
  userId: "Fixture-New",
  displayName: "  架空の追加利用者  ",
  password: PASSWORD,
};
const user = {
  id: "22222222-2222-4222-8222-222222222222",
  userId: "fixture-new",
  displayName: "架空の追加利用者",
  version: 1,
};
const proof = (): Response =>
  Response.json({ csrfToken: TOKEN, expiresAt: Date.now() + 600000 });
function setup(): ReturnType<typeof render> & {
  post: Mock<() => Promise<Response>>;
  list: Mock<() => Promise<Response>>;
  prepare: Mock<() => Promise<Response>>;
  fetcher: Mock<typeof fetch>;
  navigate: Mock;
} {
  const post = vi
    .fn<() => Promise<Response>>()
    .mockImplementation(() =>
      Promise.resolve(Response.json({ user }, { status: 201 })),
    );
  const list = vi
    .fn<() => Promise<Response>>()
    .mockImplementation(() => Promise.resolve(Response.json({ users: [] })));
  const prepare = vi
    .fn<() => Promise<Response>>()
    .mockImplementation(() => Promise.resolve(proof()));
  const fetcher = vi.fn<typeof fetch>().mockImplementation((path, options) => {
    if (path === "/api/admin/action-token") {
      return prepare();
    }
    if (path === "/api/admin/users" && options?.method === "POST") {
      return post();
    }
    if (path === "/api/admin/session") {
      return Promise.resolve(
        Response.json({ authenticated: true, kind: "admin" }),
      );
    }
    return list();
  });
  vi.stubGlobal("fetch", fetcher);
  const navigate = vi.fn();
  const view = render(
    <AdminPage setHidden={vi.fn()} navigate={navigate} retry={vi.fn()} />,
  );
  return { ...view, post, list, prepare, fetcher, navigate };
}
async function open(): Promise<void> {
  await screen.findByText("0人");
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "一般ユーザーを追加" }));
  await screen.findByRole("heading", { name: "一般ユーザーを追加" });
}
async function fill(): Promise<void> {
  const keyboard = userEvent.setup();
  await keyboard.type(
    screen.getByLabelText("ユーザーID", { exact: true }),
    input.userId,
  );
  await keyboard.type(
    screen.getByLabelText("表示名", { exact: true }),
    input.displayName,
  );
  await keyboard.type(
    screen.getByLabelText("初期パスワード", { exact: true }),
    input.password,
  );
}
function submit(): void {
  const button = screen.getByRole("button", { name: "追加する" });
  const form = button.closest("form");
  if (!form) {
    throw new Error("form missing");
  }
  fireEvent.submit(form);
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("prepares an independent token before exposing inputs and returns focus to create after cancel", async () => {
  const ctx = setup();
  let resolve: ((value: Response) => void) | undefined;
  ctx.prepare.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  await screen.findByText("0人");
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "一般ユーザーを追加" }));
  await screen.findByRole("heading", { name: "追加の準備をしています…" });
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByText("管理ユーザーでログイン中")).toBeNull();
  await act(async () => {
    resolve?.(proof());
    await Promise.resolve();
  });
  await screen.findByRole("heading", { name: "一般ユーザーを追加" });
  await fill();
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "キャンセル" }));
  await screen.findByText("0人");
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "一般ユーザーを追加" }),
  );
  expect(ctx.post).not.toHaveBeenCalled();
  expect(ctx.list).toHaveBeenCalledTimes(2);
});
it("posts once with a header token then refetches the authoritative list and focuses confirmed success", async () => {
  const ctx = setup();
  let resolve: ((value: Response) => void) | undefined;
  ctx.post.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  await open();
  await fill();
  act(() => {
    submit();
    submit();
  });
  expect(ctx.post).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "キャンセル" })).toHaveProperty(
    "disabled",
    true,
  );
  expect(screen.getByLabelText("ユーザーID", { exact: true })).toHaveProperty(
    "disabled",
    true,
  );
  ctx.list.mockImplementation(() =>
    Promise.resolve(Response.json({ users: [user] })),
  );
  await act(async () => {
    resolve?.(Response.json({ user }, { status: 201 }));
    await Promise.resolve();
  });
  await screen.findByText(user.displayName);
  expect(screen.getByText("1人")).toBeTruthy();
  expect(screen.queryByLabelText("初期パスワード", { exact: true })).toBeNull();
  await screen.findByText("fixture-new（架空の追加利用者）を追加しました。");
  expect(screen.getAllByRole("button", { name: "通知を閉じる" })).toHaveLength(
    1,
  );
  expect(document.activeElement).toBe(
    screen.getByRole("heading", { name: "一般ユーザー" }),
  );
  const options = ctx.fetcher.mock.calls.find(
    ([, options]) => options?.method === "POST",
  )?.[1];
  expect(
    JSON.parse(typeof options?.body === "string" ? options.body : "null"),
  ).toEqual(input);
  expect(options?.headers).toEqual({
    "Content-Type": "application/json",
    "X-CSRF-Token": TOKEN,
  });
  expect(ctx.list).toHaveBeenCalledTimes(2);
});
it("reports client errors before POST, retains nonsecret input and resets password visibility", async () => {
  const ctx = setup();
  await open();
  const keyboard = userEvent.setup();
  await keyboard.type(
    screen.getByLabelText("ユーザーID", { exact: true }),
    "ab",
  );
  await keyboard.type(
    screen.getByLabelText("表示名", { exact: true }),
    "架空名",
  );
  await keyboard.type(
    screen.getByLabelText("初期パスワード", { exact: true }),
    PASSWORD,
  );
  await keyboard.click(
    screen.getByRole("button", { name: "初期パスワードを表示" }),
  );
  act(submit);
  expect(ctx.post).not.toHaveBeenCalled();
  expect(screen.getByLabelText("ユーザーID", { exact: true })).toHaveProperty(
    "value",
    "ab",
  );
  expect(document.activeElement).toBe(
    screen.getByLabelText("ユーザーID", { exact: true }),
  );
  expect(
    screen.getByLabelText("初期パスワード", { exact: true }),
  ).toHaveProperty("value", "");
  expect(
    screen.getByLabelText("初期パスワード", { exact: true }),
  ).toHaveProperty("type", "password");
});
it.each([
  [409, "USER_ID_CONFLICT"],
  [400, "INVALID_INPUT"],
])(
  "retains correctable input and clears the secret for %i %s",
  async (status, code) => {
    const ctx = setup();
    ctx.post.mockImplementation(() =>
      Promise.resolve(
        Response.json(
          {
            error: {
              code,
              ...(status === 400 ? { fields: { displayName: "format" } } : {}),
            },
          },
          { status },
        ),
      ),
    );
    await open();
    await fill();
    act(submit);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "追加する" })).toHaveProperty(
        "disabled",
        false,
      );
    });
    expect(screen.getByLabelText("ユーザーID", { exact: true })).toHaveProperty(
      "value",
      input.userId,
    );
    expect(screen.getByLabelText("表示名", { exact: true })).toHaveProperty(
      "value",
      input.displayName,
    );
    expect(
      screen.getByLabelText("初期パスワード", { exact: true }),
    ).toHaveProperty("value", "");
    expect(ctx.prepare).toHaveBeenCalledTimes(1);
    expect(ctx.post).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(
      screen.getByLabelText(status === 409 ? "ユーザーID" : "表示名", {
        exact: true,
      }),
    );
  },
);
it("requires a fresh token after rejection and preserves ID/name without automatically resending", async () => {
  const ctx = setup();
  ctx.post.mockImplementation(() =>
    Promise.resolve(
      Response.json({ error: { code: "INVALID_REQUEST" } }, { status: 403 }),
    ),
  );
  await open();
  await fill();
  act(submit);
  await screen.findByRole("button", { name: "追加画面を開き直す" });
  expect(screen.getByRole("button", { name: "追加する" })).toHaveProperty(
    "disabled",
    true,
  );
  expect(
    screen.getByLabelText("初期パスワード", { exact: true }),
  ).toHaveProperty("value", "");
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "追加画面を開き直す" }));
  await screen.findByRole("heading", { name: "一般ユーザーを追加" });
  expect(screen.getByLabelText("ユーザーID", { exact: true })).toHaveProperty(
    "value",
    input.userId,
  );
  expect(ctx.prepare).toHaveBeenCalledTimes(2);
  expect(ctx.post).toHaveBeenCalledTimes(1);
});
it.each(["disconnect", "malformed", "RESULT_UNKNOWN"])(
  "does not replay %s and never treats a matching current list as the operation receipt",
  async (mode) => {
    const ctx = setup();
    ctx.post.mockImplementation(() =>
      mode === "disconnect"
        ? Promise.reject(new Error("fictional"))
        : Promise.resolve(
            mode === "malformed"
              ? Response.json(
                  { user: { ...user, password_record: "must-not-cross" } },
                  { status: 201 },
                )
              : Response.json(
                  { error: { code: "RESULT_UNKNOWN" } },
                  { status: 503 },
                ),
          ),
    );
    await open();
    await fill();
    act(submit);
    await screen.findByRole("button", { name: "現在の一覧を確認する" });
    expect(
      screen.getByLabelText("初期パスワード", { exact: true }),
    ).toHaveProperty("value", "");
    expect(
      screen.queryByText("fixture-new（架空の追加利用者）を追加しました。"),
    ).toBeNull();
    ctx.list.mockImplementation(() =>
      Promise.resolve(Response.json({ users: [user] })),
    );
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "現在の一覧を確認する" }));
    await screen.findByText(user.displayName);
    expect(
      screen.getByText(/直前の追加操作の成功を証明するものではありません/u),
    ).toBeTruthy();
    expect(ctx.post).toHaveBeenCalledTimes(1);
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "一般ユーザーを追加" }));
    await screen.findByRole("heading", { name: "一般ユーザーを追加" });
    expect(ctx.prepare).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText("ユーザーID", { exact: true })).toHaveProperty(
      "value",
      "",
    );
  },
);
it("retries only the list after confirmed creation and a list transport failure", async () => {
  const ctx = setup();
  await open();
  await fill();
  ctx.list.mockRejectedValueOnce(new Error("fictional list failure"));
  act(submit);
  await screen.findByRole("heading", {
    name: "追加は完了しましたが、一覧を取得できませんでした",
  });
  expect(screen.getByText("件数を確認できません")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "通知を閉じる" })).toBeNull();
  expect(
    screen.getByRole("button", { name: "一般ユーザーを追加" }),
  ).toHaveProperty("disabled", true);
  expect(screen.queryByText("0人")).toBeNull();
  ctx.list.mockImplementation(() =>
    Promise.resolve(Response.json({ users: [user] })),
  );
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "一覧を再取得する" }));
  await screen.findByText(user.displayName);
  expect(ctx.post).toHaveBeenCalledTimes(1);
  expect(ctx.list).toHaveBeenCalledTimes(3);
});
it.each([
  [401, "SESSION_EXPIRED"],
  [401, "NOT_AUTHENTICATED"],
  [503, "AUTH_UNAVAILABLE"],
])("hides form, list and login badge after %s %s", async (status, code) => {
  const ctx = setup();
  ctx.post.mockImplementation(() =>
    Promise.resolve(Response.json({ error: { code } }, { status })),
  );
  await open();
  await fill();
  act(submit);
  await screen.findByRole("heading", {
    name:
      status === 401
        ? "管理ログイン画面に移動しています…"
        : "管理認証を確認できませんでした",
  });
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.queryByText("管理ユーザーでログイン中")).toBeNull();
  expect(ctx.post).toHaveBeenCalledTimes(1);
});
it("aborts a stalled write after the deadline and rejects a later success without replay", async () => {
  const ctx = setup();
  await open();
  await fill();
  let resolve: ((value: Response) => void) | undefined;
  ctx.post.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  vi.useFakeTimers();
  act(submit);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15000);
  });
  expect(
    screen.getByRole("button", { name: "現在の一覧を確認する" }),
  ).toBeTruthy();
  const options = ctx.fetcher.mock.calls.find(
    ([, options]) => options?.method === "POST",
  )?.[1];
  expect(options?.signal?.aborted).toBe(true);
  await act(async () => {
    resolve?.(Response.json({ user }, { status: 201 }));
    await Promise.resolve();
  });
  expect(
    screen.queryByText("fixture-new（架空の追加利用者）を追加しました。"),
  ).toBeNull();
  expect(ctx.post).toHaveBeenCalledTimes(1);
});
it("clears the draft and ignores a stale save response across persisted navigation", async () => {
  const ctx = setup();
  await open();
  await fill();
  let resolve: ((value: Response) => void) | undefined;
  ctx.post.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  act(submit);
  act(() => {
    window.dispatchEvent(
      new PageTransitionEvent("pagehide", { persisted: true }),
    );
    window.dispatchEvent(
      new PageTransitionEvent("pageshow", { persisted: true }),
    );
  });
  await screen.findByText("0人");
  await act(async () => {
    resolve?.(Response.json({ user }, { status: 201 }));
    await Promise.resolve();
  });
  expect(
    screen.queryByText("fixture-new（架空の追加利用者）を追加しました。"),
  ).toBeNull();
  expect(ctx.post).toHaveBeenCalledTimes(1);
});
it.each([
  { ...input, userId: " ab" },
  { ...input, userId: "a".repeat(65) },
  { ...input, displayName: "名\n" },
  { ...input, displayName: "名\ud800" },
  { ...input, displayName: "名\u2028" },
  { ...input, displayName: "名".repeat(101) },
  { ...input, password: "x".repeat(14) },
  { ...input, password: "x".repeat(129) },
  { ...input, password: "x".repeat(15) + "\u0000" },
  { ...input, password: "x".repeat(15) + "\udfff" },
])("rejects invalid input without normalizing the password", (value) => {
  expect(Object.keys(checkCreateInput(value)).length).toBeGreaterThan(0);
});
it("accepts code point limits, trims only the display name and preserves password whitespace", () => {
  expect(
    checkCreateInput({
      userId: "ABC",
      displayName: " " + "😀".repeat(100) + " ",
      password: " " + "😀".repeat(13) + " ",
    }),
  ).toEqual({});
});
it.each([
  [201, { user: { ...user, version: 2 } }],
  [201, { user: { ...user, userId: "different-user" } }],
  [201, { user: { ...user, displayName: "different" } }],
  [201, { user, extra: true }],
  [409, { error: { code: "VERSION_CONFLICT" } }],
  [401, { error: { code: "AUTH_UNAVAILABLE" } }],
  [503, { error: { code: "SESSION_EXPIRED" } }],
  [
    403,
    { error: { code: "INVALID_REQUEST", fields: { password: "required" } } },
  ],
])(
  "treats ambiguous mutation response %i as unknown",
  async (status, value) => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(Response.json(value, { status })),
    );
    expect(
      await createUser(input, TOKEN, new AbortController().signal),
    ).toEqual({ kind: "unknown" });
  },
);
it("fails closed on malformed preparation and HTML mutation responses", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json({ csrfToken: TOKEN, expiresAt: Date.now() - 1 }),
      ),
  );
  expect(await prepareAction(new AbortController().signal)).toEqual({
    kind: "unavailable",
  });
  vi.stubGlobal(
    "fetch",
    vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response("login", { headers: { "Content-Type": "text/html" } }),
      ),
  );
  expect(await createUser(input, TOKEN, new AbortController().signal)).toEqual({
    kind: "unknown",
  });
});
it("refuses a locally expired proof before sending a write", async () => {
  const ctx = setup();
  await open();
  await fill();
  vi.useFakeTimers();
  vi.setSystemTime(Date.now() + 600001);
  act(submit);
  expect(
    screen.getByRole("button", { name: "追加画面を開き直す" }),
  ).toBeTruthy();
  expect(ctx.post).not.toHaveBeenCalled();
  expect(
    screen.getByLabelText("初期パスワード", { exact: true }),
  ).toHaveProperty("value", "");
});
it("fails closed when preparation stalls without exposing form content", async () => {
  const ctx = setup();
  await screen.findByText("0人");
  ctx.prepare.mockImplementation(() => new Promise(() => {}));
  vi.useFakeTimers();
  act(() => {
    fireEvent.click(screen.getByRole("button", { name: "一般ユーザーを追加" }));
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15000);
  });
  expect(
    screen.getByRole("heading", { name: "管理認証を確認できませんでした" }),
  ).toBeTruthy();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByText("管理ユーザーでログイン中")).toBeNull();
  expect(ctx.post).not.toHaveBeenCalled();
});

it("補足を開閉しても入力とエラーの関連を保ち、追加を実行しない", async () => {
  const { post } = setup();
  await open();
  const actor = userEvent.setup();
  const input = screen.getByLabelText("ユーザーID");
  await actor.type(input, "ab");
  const help = screen.getByRole("button", { name: "ユーザーIDの説明" });
  expect(screen.queryByRole("note")).toBeNull();
  await actor.hover(screen.getByRole("button", { name: "表示名の説明" }));
  expect((await screen.findByRole("note")).textContent).toContain("100文字");
  await actor.hover(help);
  const note = await screen.findByRole("note");
  expect(note.textContent).toContain("小文字");
  await actor.hover(note);
  expect(screen.getByRole("note")).toBe(note);
  await actor.click(help);
  await actor.keyboard("{Escape}");
  expect(screen.queryByRole("note")).toBeNull();
  expect(input).toHaveProperty("value", "ab");
  await actor.click(screen.getByRole("button", { name: "追加する" }));
  expect(input.getAttribute("aria-describedby")).toBe("create-id-error");
  expect(document.getElementById("create-id-error")?.textContent).toContain(
    "3〜64文字",
  );
  expect(post).not.toHaveBeenCalled();
});
