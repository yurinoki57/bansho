import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LoginPage } from "../src/features/admin-login/LoginPage";
import { submitLogin } from "../src/features/admin-login/api";
import { readInitialPage } from "../src/bootstrap";

const initial = {
  requestId: "A".repeat(43),
  csrfToken: "B".repeat(42) + "A",
  reason: "" as const,
};
const failure =
  "ユーザーIDまたはパスワードが正しくありません。確認して、もう一度お試しください。";
function input(label: string): HTMLInputElement {
  const element = screen.getByLabelText(label, { exact: true });
  if (!(element instanceof HTMLInputElement)) {
    throw new Error("Expected input");
  }
  return element;
}
function fill(
  password = "fictional-login-password",
  userId = "Fixture-ADMIN",
): void {
  fireEvent.change(input("ユーザーID"), { target: { value: userId } });
  fireEvent.change(input("パスワード"), { target: { value: password } });
}
function requestMock(
  response: Response,
): ReturnType<typeof vi.fn<typeof fetch>> {
  const mock = vi.fn<typeof fetch>().mockResolvedValue(response);
  vi.stubGlobal("fetch", mock);
  return mock;
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("connected login screen", () => {
  it("keeps required-field feedback and focuses the first empty field without a request", async () => {
    const mock = requestMock(Response.json({ next: "/admin" }));
    render(<LoginPage reload={vi.fn()} initial={initial} navigate={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "ログイン" }));
    expect(screen.getByText("ユーザーIDを入力してください。")).toBeTruthy();
    expect(screen.getByText("パスワードを入力してください。")).toBeTruthy();
    expect(document.activeElement).toBe(input("ユーザーID"));
    expect(mock).not.toHaveBeenCalled();
  });
  it.each([
    ["short", "fixture-admin"],
    ["fictional-login-password", "bad id"],
    ["x".repeat(129), "fixture-admin"],
    ["fictional-login-password\t", "fixture-admin"],
  ])(
    "uses the same rejection for malformed credentials %j",
    async (password, userId) => {
      const mock = requestMock(Response.json({ next: "/admin" }));
      render(
        <LoginPage reload={vi.fn()} initial={initial} navigate={vi.fn()} />,
      );
      fill(password, userId);
      await userEvent.click(
        screen.getByRole("button", { name: "パスワードを表示" }),
      );
      await userEvent.click(screen.getByRole("button", { name: "ログイン" }));
      expect(screen.getByRole("alert").textContent).toBe(failure);
      expect(document.activeElement).toBe(screen.getByRole("alert"));
      expect(input("パスワード").value).toBe("");
      expect(input("パスワード").type).toBe("password");
      expect(input("ユーザーID").value).toBe(userId);
      expect(screen.queryByText(/15〜128/)).toBeNull();
      expect(mock).not.toHaveBeenCalled();
    },
  );
  it("supports the eye button and Enter, prevents duplicate submissions and navigates only to the fixed target", async () => {
    let complete: ((response: Response) => void) | undefined;
    const mock = vi.fn<typeof fetch>().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          complete = resolve;
        }),
    );
    vi.stubGlobal("fetch", mock);
    const navigate = vi.fn();
    render(
      <StrictMode>
        <LoginPage reload={vi.fn()} initial={initial} navigate={navigate} />
      </StrictMode>,
    );
    fill();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "パスワードを表示" }));
    expect(input("パスワード").type).toBe("text");
    await user.click(input("パスワード"));
    await user.keyboard("{Enter}{Enter}");
    expect(mock).toHaveBeenCalledOnce();
    expect(
      screen
        .getByRole("button", { name: "ログイン中…" })
        .hasAttribute("disabled"),
    ).toBe(true);
    complete?.(Response.json({ next: "/admin" }));
    await waitFor(() => {
      expect(navigate).toHaveBeenCalledExactlyOnceWith("/admin");
    });
  });
  it.each([
    [401, "INVALID_CREDENTIALS", failure],
    [400, "INVALID_INPUT", failure],
    [
      429,
      "LOGIN_LIMITED",
      "試行回数が上限に達しました。時間をおいて再度お試しください。",
    ],
    [
      503,
      "AUTH_UNAVAILABLE",
      "ログイン処理を完了できませんでした。時間をおいて再度お試しください。",
    ],
  ])(
    "clears the password and enables manual retry after status %i",
    async (status, code, message) => {
      const mock = requestMock(Response.json({ error: { code } }, { status }));
      const navigate = vi.fn();
      render(
        <LoginPage reload={vi.fn()} initial={initial} navigate={navigate} />,
      );
      fill();
      await userEvent.click(screen.getByRole("button", { name: "ログイン" }));
      expect((await screen.findByRole("alert")).textContent).toBe(message);
      expect(input("パスワード").value).toBe("");
      expect(input("ユーザーID").value).toBe("Fixture-ADMIN");
      expect(navigate).not.toHaveBeenCalled();
      expect(mock).toHaveBeenCalledOnce();
      expect(
        screen
          .getByRole("button", { name: "ログイン" })
          .hasAttribute("disabled"),
      ).toBe(false);
    },
  );
  it("requires reopening an invalid request and does not retry it automatically", async () => {
    const mock = requestMock(
      Response.json({ error: { code: "INVALID_REQUEST" } }, { status: 403 }),
    );
    render(<LoginPage reload={vi.fn()} initial={initial} navigate={vi.fn()} />);
    fill();
    await userEvent.click(screen.getByRole("button", { name: "ログイン" }));
    expect(
      (
        await screen.findByRole("link", { name: "ログイン画面を開き直す" })
      ).getAttribute("href"),
    ).toBe("/admin/login");
    expect(
      screen.getByRole("button", { name: "ログイン" }).hasAttribute("disabled"),
    ).toBe(true);
    expect(mock).toHaveBeenCalledOnce();
  });
  it("does not navigate for a forged next value or a late response after unmount", async () => {
    requestMock(Response.json({ next: "https://other.example" }));
    const navigate = vi.fn();
    const first = render(
      <LoginPage reload={vi.fn()} initial={initial} navigate={navigate} />,
    );
    fill();
    await userEvent.click(screen.getByRole("button", { name: "ログイン" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "完了できませんでした",
    );
    first.unmount();
    let complete: ((response: Response) => void) | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation(
        () =>
          new Promise<Response>((resolve) => {
            complete = resolve;
          }),
      ),
    );
    const second = render(
      <LoginPage reload={vi.fn()} initial={initial} navigate={navigate} />,
    );
    fill();
    await userEvent.click(screen.getByRole("button", { name: "ログイン" }));
    second.unmount();
    complete?.(Response.json({ next: "/admin" }));
    await Promise.resolve();
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe("login response boundary", () => {
  const submission = {
    userId: "fixture-admin",
    password: "fictional-login-password",
    requestId: initial.requestId,
    csrfToken: initial.csrfToken,
  };
  it.each([
    [200, { next: "/admin", unexpected: true }],
    [200, { next: 1 }],
    [200, {}],
    [401, { error: { code: "AUTH_UNAVAILABLE" } }],
    [503, { error: { code: "INVALID_CREDENTIALS" } }],
    [
      403,
      { error: { code: "INVALID_REQUEST", fields: { password: "format" } } },
    ],
    [400, { error: { code: "INVALID_INPUT", fields: { unknown: "format" } } }],
    [500, { error: { code: "AUTH_UNAVAILABLE" } }],
  ])("rejects an out-of-contract response %i %j", async (status, body) => {
    requestMock(Response.json(body, { status }));
    expect(await submitLogin(submission, new AbortController().signal)).toEqual(
      { kind: "invalid-response" },
    );
  });
  it("separates invalid JSON, content type, network failure and cancellation", async () => {
    requestMock(
      new Response("{", { headers: { "Content-Type": "application/json" } }),
    );
    expect(
      (await submitLogin(submission, new AbortController().signal)).kind,
    ).toBe("invalid-response");
    requestMock(
      new Response("{}", { headers: { "Content-Type": "text/html" } }),
    );
    expect(
      (await submitLogin(submission, new AbortController().signal)).kind,
    ).toBe("invalid-response");
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockRejectedValue(new TypeError("fictional transport failure")),
    );
    expect(
      (await submitLogin(submission, new AbortController().signal)).kind,
    ).toBe("network-failure");
    const controller = new AbortController();
    controller.abort();
    expect((await submitLogin(submission, controller.signal)).kind).toBe(
      "aborted",
    );
  });
  it("keeps field-required errors but maps format errors to common credential feedback", async () => {
    requestMock(
      Response.json(
        { error: { code: "INVALID_INPUT", fields: { password: "format" } } },
        { status: 400 },
      ),
    );
    expect(await submitLogin(submission, new AbortController().signal)).toEqual(
      { kind: "credentials" },
    );
    requestMock(
      Response.json(
        { error: { code: "INVALID_INPUT", fields: { password: "required" } } },
        { status: 400 },
      ),
    );
    expect(await submitLogin(submission, new AbortController().signal)).toEqual(
      { kind: "required", fields: { password: "required" } },
    );
  });
});

it("validates bootstrap data, rejects noncanonical tokens and never interprets arbitrary reasons", () => {
  expect(readInitialPage({ page: "login", ...initial })).toEqual({
    page: "login",
    ...initial,
  });
  for (const value of [
    { page: "login", ...initial, requestId: "A".repeat(42) + "B" },
    { page: "login", ...initial, reason: "<script>" },
    { page: "admin", requestId: initial.requestId },
    { page: "other" },
  ]) {
    expect(readInitialPage(value)).toBeUndefined();
  }
});

it("reloads a restored login page so the server can redirect an already authenticated browser", () => {
  const reload = vi.fn();
  render(<LoginPage initial={initial} navigate={vi.fn()} reload={reload} />);
  fireEvent(window, new PageTransitionEvent("pageshow", { persisted: true }));
  expect(reload).toHaveBeenCalledOnce();
});
