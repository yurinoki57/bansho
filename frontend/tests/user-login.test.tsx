import { StrictMode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { UserLoginPage } from "../src/features/user-login/UserLoginPage";
import { submitUserLogin } from "../src/features/user-login/api";
import { readInitialPage } from "../src/bootstrap";
const initial = {
  kind: "ready" as const,
  displayName: "サンプルアプリ",
  resourceOrigin: "https://resource.example.invalid",
  requestId: "A".repeat(43),
  csrfToken: "B".repeat(42) + "A",
  authorizationRequestId: "11111111-1111-4111-8111-111111111111",
  expiredSession: false,
};
const next = "/oidc/continue?request=" + initial.authorizationRequestId;
function input(label: string): HTMLInputElement {
  const element = screen.getByLabelText(label, { exact: true });
  if (!(element instanceof HTMLInputElement)) {
    throw new Error("Expected input");
  }
  return element;
}
function fill(): void {
  fireEvent.change(input("ユーザーID"), { target: { value: "fixture-user" } });
  fireEvent.change(input("パスワード"), {
    target: { value: "fictional-password" },
  });
}
function mock(response: Response): ReturnType<typeof vi.fn<typeof fetch>> {
  const fn = vi.fn<typeof fetch>().mockResolvedValue(response);
  vi.stubGlobal("fetch", fn);
  return fn;
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("focuses input feedback without a request and retains entered values before any request", async () => {
  const fn = mock(Response.json({ next }));
  render(
    <UserLoginPage initial={initial} navigate={vi.fn()} reload={vi.fn()} />,
  );
  await userEvent.click(screen.getByRole("button", { name: "ログイン" }));
  expect(document.activeElement).toBe(input("ユーザーID"));
  expect(fn).not.toHaveBeenCalled();
  fireEvent.change(input("ユーザーID"), { target: { value: "bad id" } });
  fireEvent.change(input("パスワード"), {
    target: { value: "fictional-password" },
  });
  await userEvent.click(
    screen.getByRole("button", { name: "パスワードを表示" }),
  );
  await userEvent.click(screen.getByRole("button", { name: "ログイン" }));
  expect(input("ユーザーID").value).toBe("bad id");
  expect(input("パスワード").value).toBe("fictional-password");
  expect(input("パスワード").type).toBe("text");
  expect(document.activeElement).toBe(input("ユーザーID"));
  expect(screen.queryByText("パスワードの形式を確認してください。")).toBeNull();
});
it("submits once with Enter, clears password while pending and navigates only after validated success", async () => {
  let complete: ((value: Response) => void) | undefined;
  const fn = vi.fn<typeof fetch>().mockImplementation(
    () =>
      new Promise<Response>((resolve) => {
        complete = resolve;
      }),
  );
  vi.stubGlobal("fetch", fn);
  const navigate = vi.fn();
  render(
    <StrictMode>
      <UserLoginPage initial={initial} navigate={navigate} reload={vi.fn()} />
    </StrictMode>,
  );
  fill();
  await userEvent.click(
    screen.getByRole("button", { name: "パスワードを表示" }),
  );
  await userEvent.type(input("パスワード"), "{enter}");
  fireEvent.submit(
    screen.getByRole("button", { name: "ログイン中…" }).closest("form") ??
      document.body,
  );
  expect(fn).toHaveBeenCalledTimes(1);
  expect(input("パスワード").value).toBe("");
  expect(input("パスワード").type).toBe("password");
  expect(input("ユーザーID").disabled).toBe(true);
  complete?.(Response.json({ next }));
  await waitFor(() => {
    expect(navigate).toHaveBeenCalledWith(next);
  });
});
it.each([
  [401, "INVALID_CREDENTIALS", "正しくありません"],
  [429, "LOGIN_LIMITED", "約5分後"],
  [503, "AUTH_UNAVAILABLE", "完了を確認できません"],
] as const)(
  "shows API %i without losing ID or retaining password",
  async (status, code, message) => {
    mock(Response.json({ error: { code } }, { status }));
    render(
      <UserLoginPage initial={initial} navigate={vi.fn()} reload={vi.fn()} />,
    );
    fill();
    await userEvent.click(screen.getByRole("button", { name: "ログイン" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(message);
    });
    expect(document.activeElement).toBe(screen.getByRole("alert"));
    expect(input("ユーザーID").value).toBe("fixture-user");
    expect(input("パスワード").value).toBe("");
  },
);
it("does not turn an unknown transport outcome into failure or automatically replay credentials", async () => {
  const fn = vi
    .fn<typeof fetch>()
    .mockRejectedValue(new Error("private detail"));
  vi.stubGlobal("fetch", fn);
  const navigate = vi.fn();
  render(
    <UserLoginPage initial={initial} navigate={navigate} reload={vi.fn()} />,
  );
  fill();
  await userEvent.click(screen.getByRole("button", { name: "ログイン" }));
  await screen.findByRole("button", { name: "保護対象の状態を確認" });
  expect(screen.getByRole("alert").textContent).toContain(
    "完了を確認できません",
  );
  expect(input("パスワード").value).toBe("");
  expect(fn).toHaveBeenCalledTimes(1);
  await userEvent.click(
    screen.getByRole("button", { name: "保護対象の状態を確認" }),
  );
  expect(navigate).toHaveBeenCalledWith(initial.resourceOrigin + "/");
  expect(fn).toHaveBeenCalledTimes(1);
});
it.each([
  ["LOGIN_REQUEST_EXPIRED", true],
  ["INVALID_REQUEST", false],
] as const)(
  "removes the form for %s and offers recovery only for verified expiry",
  async (code, recovery) => {
    mock(Response.json({ error: { code } }, { status: 403 }));
    const navigate = vi.fn();
    render(
      <UserLoginPage initial={initial} navigate={navigate} reload={vi.fn()} />,
    );
    fill();
    await userEvent.click(screen.getByRole("button", { name: "ログイン" }));
    await waitFor(() => {
      expect(screen.queryByLabelText("パスワード", { exact: true })).toBeNull();
    });
    expect(document.activeElement?.tagName).toBe("H1");
    const button = screen.queryByRole("button", {
      name: "保護対象からやり直す",
    });
    expect(!!button).toBe(recovery);
    if (button) {
      await userEvent.click(button);
      expect(navigate).toHaveBeenCalledWith(initial.resourceOrigin + "/");
    }
  },
);
it("initial invalid/unavailable pages never show a login form; unavailable only rechecks the page", async () => {
  const reload = vi.fn();
  render(
    <UserLoginPage
      initial={{ kind: "invalid" }}
      navigate={vi.fn()}
      reload={reload}
    />,
  );
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.queryByLabelText("ユーザーID")).toBeNull();
  cleanup();
  render(
    <UserLoginPage
      initial={{ kind: "unavailable" }}
      navigate={vi.fn()}
      reload={reload}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "再確認" }));
  expect(reload).toHaveBeenCalledTimes(1);
});
it("displays server-confirmed parent expiry and reloads a persisted history entry", () => {
  const reload = vi.fn();
  render(
    <UserLoginPage
      initial={{ ...initial, expiredSession: true }}
      navigate={vi.fn()}
      reload={reload}
    />,
  );
  expect(screen.getByRole("alert").textContent).toContain(
    "有効期限が切れました",
  );
  fireEvent(window, new PageTransitionEvent("pageshow", { persisted: true }));
  expect(reload).toHaveBeenCalledTimes(1);
});
it("rejects unsafe bootstrap targets and missing proofs", () => {
  const data = {
    page: "user-login",
    displayName: initial.displayName,
    resourceOrigin: initial.resourceOrigin,
    requestId: initial.requestId,
    csrfToken: initial.csrfToken,
    authorizationRequestId: initial.authorizationRequestId,
    reason: "",
  };
  expect(readInitialPage(data)).toBeDefined();
  for (const value of [
    "javascript:bad()",
    "https://resource.example.invalid/path",
    "https://user@resource.example.invalid",
  ]) {
    expect(readInitialPage({ ...data, resourceOrigin: value })).toBeUndefined();
  }
  expect(readInitialPage({ ...data, csrfToken: undefined })).toBeUndefined();
  expect(
    readInitialPage({
      page: "user-login-invalid",
      resourceOrigin: initial.resourceOrigin,
    }),
  ).toBeUndefined();
});
it.each([
  Response.json({ next: "https://evil.example.invalid" }),
  Response.json({ next: "/oidc/continue?request=other" }),
  Response.json({ next, extra: 1 }),
  new Response("html", { headers: { "Content-Type": "text/html" } }),
  Response.json({ error: { code: "INVALID_REQUEST" } }, { status: 200 }),
  Response.json(
    {
      error: { code: "LOGIN_REQUEST_EXPIRED", fields: { userId: "required" } },
    },
    { status: 403 },
  ),
])(
  "treats unexpected response as unknown without navigation",
  async (response) => {
    mock(response);
    expect(
      await submitUserLogin(
        {
          userId: "fixture-user",
          password: "fictional-password",
          requestId: initial.requestId,
          csrfToken: initial.csrfToken,
        },
        next,
        new AbortController().signal,
      ),
    ).toEqual({ kind: "unknown" });
  },
);
