import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import type { AdminPageProps } from "../src/features/admin-shell/AdminPage";
import { useAdminSession } from "../src/features/admin-shell/use-admin-session";
import { UnavailablePanel } from "../src/shared/UnavailablePanel";
function SessionProbe({
  setHidden,
  navigate,
  retry,
}: AdminPageProps): ReactElement | null {
  const display = useAdminSession(setHidden, navigate);
  return display.kind === "active" ? (
    <p>管理ユーザーとしてログインしています。</p>
  ) : display.kind === "unavailable" ? (
    <UnavailablePanel onRetry={retry} />
  ) : null;
}

import { checkSession } from "../src/features/admin-shell/api";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("hides cached content synchronously, checks once on restored pages and displays it only after verification", async () => {
  let complete: ((response: Response) => void) | undefined;
  const request = vi.fn<typeof fetch>().mockImplementation(
    () =>
      new Promise<Response>((resolve) => {
        complete = resolve;
      }),
  );
  vi.stubGlobal("fetch", request);
  const navigate = vi.fn();
  const setHidden = vi.fn();
  render(
    <SessionProbe setHidden={setHidden} navigate={navigate} retry={vi.fn()} />,
  );
  expect(
    screen.getByText("管理ユーザーとしてログインしています。"),
  ).toBeTruthy();
  act(() => {
    window.dispatchEvent(
      new PageTransitionEvent("pagehide", { persisted: true }),
    );
  });
  expect(setHidden).toHaveBeenLastCalledWith(true);
  act(() => {
    window.dispatchEvent(
      new PageTransitionEvent("pageshow", { persisted: true }),
    );
  });
  expect(
    screen.queryByText("管理ユーザーとしてログインしています。"),
  ).toBeNull();
  complete?.(Response.json({ authenticated: true, kind: "admin" }));
  await screen.findByText("管理ユーザーとしてログインしています。");
  expect(request).toHaveBeenCalledOnce();
  expect(navigate).not.toHaveBeenCalled();
});
it("reveals a restored page when a fast verification is batched with the checking state", async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ authenticated: true, kind: "admin" }));
  vi.stubGlobal("fetch", request);
  const root = document.createElement("div");
  document.body.append(root);
  const setHidden = (hidden: boolean): void => {
    root.toggleAttribute("hidden", hidden);
  };
  const view = render(
    <SessionProbe setHidden={setHidden} navigate={vi.fn()} retry={vi.fn()} />,
    { container: root },
  );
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
  expect(request).toHaveBeenCalledOnce();
  expect(root.hidden).toBe(false);
  expect(
    screen.getByText("管理ユーザーとしてログインしています。"),
  ).toBeTruthy();
  view.unmount();
  root.remove();
});
it.each([
  ["NOT_AUTHENTICATED", "/admin/login"],
  ["SESSION_EXPIRED", "/admin/login?reason=expired"],
])(
  "redirects a restored page after %s without showing its content",
  async (code, target) => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(Response.json({ error: { code } }, { status: 401 })),
    );
    const navigate = vi.fn();
    render(
      <SessionProbe setHidden={vi.fn()} navigate={navigate} retry={vi.fn()} />,
    );
    act(() => {
      window.dispatchEvent(
        new PageTransitionEvent("pageshow", { persisted: true }),
      );
    });
    await waitFor(() => {
      expect(navigate).toHaveBeenCalledExactlyOnceWith(target);
    });
    expect(
      screen.queryByText("管理ユーザーとしてログインしています。"),
    ).toBeNull();
  },
);
it("shows a retry without claiming logout when verification fails", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json({ error: { code: "AUTH_UNAVAILABLE" } }, { status: 503 }),
      ),
  );
  render(
    <SessionProbe setHidden={vi.fn()} navigate={vi.fn()} retry={vi.fn()} />,
  );
  act(() => {
    window.dispatchEvent(
      new PageTransitionEvent("pageshow", { persisted: true }),
    );
  });
  expect(
    await screen.findByRole("heading", { name: "認証状態を確認できません" }),
  ).toBeTruthy();
  expect(
    screen.queryByText("管理ユーザーとしてログインしています。"),
  ).toBeNull();
});
it.each([
  [200, { authenticated: true, kind: "user" }],
  [200, { authenticated: true, kind: "admin", extra: true }],
  [401, { error: { code: "AUTH_UNAVAILABLE" } }],
  [503, { error: { code: "SESSION_EXPIRED" } }],
])("rejects invalid session responses %i %j", async (status, body) => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>().mockResolvedValue(Response.json(body, { status })),
  );
  expect(await checkSession(new AbortController().signal)).toEqual({
    kind: "invalid-response",
  });
});
