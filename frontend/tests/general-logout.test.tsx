import type { Mock } from "vitest";
import { afterEach, it, expect, vi } from "vitest";
import {
  render,
  screen,
  fireEvent,
  cleanup,
  waitFor,
  act,
} from "@testing-library/react";
import { GeneralLogoutPage } from "../src/features/general-logout/GeneralLogoutPage";
import { generalLogout } from "../src/features/general-logout/api";
import type { GeneralLogoutInitial } from "../src/features/general-logout/types";
const initial: GeneralLogoutInitial = {
  kind: "op",
  operation: {
    operationId: "11111111-1111-4111-8111-111111111111",
    csrfToken: "A".repeat(43),
    state: "public-state",
    userId: "fixture-user",
    displayName: "架空アプリ",
    resourceOrigin: "https://app.example.invalid",
    rpBound: true,
  },
  alreadyEnded: false,
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function setup(input: GeneralLogoutInitial = initial): {
  fetcher: Mock<typeof fetch>;
  navigate: Mock;
  setHidden: Mock;
} {
  const fetcher = vi.fn<typeof fetch>(),
    navigate = vi.fn(),
    setHidden = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  render(
    <GeneralLogoutPage
      initial={input}
      navigate={navigate}
      setHidden={setHidden}
    />,
  );
  return { fetcher, navigate, setHidden };
}
it("shows the approved account/scope and cancels through its own API without the public state in the body", async () => {
  const f = setup();
  expect(screen.getByText("fixture-user")).toBeTruthy();
  expect(document.activeElement?.textContent).toBe("ログアウトしますか？");
  f.fetcher.mockResolvedValueOnce(Response.json({ status: "cancelled" }));
  fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
  await waitFor(() => {
    expect(f.navigate).toHaveBeenCalledWith(
      "https://app.example.invalid/bansho/logout/cancel?state=public-state",
    );
  });
  expect(f.fetcher.mock.calls[0]?.[1]?.body).toBe(
    JSON.stringify({
      operationId: initial.operation.operationId,
      csrfToken: "A".repeat(43),
    }),
  );
});
it("excludes duplicate execution while pending and follows only the same registered callback/state", async () => {
  const f = setup();
  let resolve: ((r: Response) => void) | undefined;
  f.fetcher.mockReturnValueOnce(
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
    resolve?.(
      Response.json({
        status: "ended",
        next: "https://app.example.invalid/bansho/logout/callback?state=public-state",
      }),
    );
    return Promise.resolve();
  });
  expect(f.navigate).toHaveBeenCalledWith(
    "https://app.example.invalid/bansho/logout/callback?state=public-state",
  );
});
it("observes an unknown outcome before enabling a fresh explicit execution", async () => {
  const f = setup();
  f.fetcher.mockRejectedValueOnce(new Error("fictional loss"));
  fireEvent.click(screen.getByRole("button", { name: "ログアウト" }));
  await screen.findByRole("button", { name: "状態を確認" });
  expect(f.navigate).not.toHaveBeenCalled();
  f.fetcher.mockResolvedValueOnce(
    Response.json({ status: "prepared", next: null }),
  );
  fireEvent.click(screen.getByRole("button", { name: "状態を確認" }));
  await screen.findByRole("button", { name: "ログアウト" });
  expect(f.fetcher.mock.calls[1]?.[0]).toBe("/api/user/logout/status");
});
it("keeps OP-only completion distinct from whole completion", async () => {
  const f = setup();
  f.fetcher.mockResolvedValueOnce(
    Response.json({ status: "ended", next: null }),
  );
  fireEvent.click(screen.getByRole("button", { name: "ログアウト" }));
  await screen.findByRole("heading", { name: "番所からログアウトしました" });
  expect(f.navigate).not.toHaveBeenCalled();
  expect(
    screen.queryByRole("heading", { name: "ログアウトしました" }),
  ).toBeNull();
});
it("requires an observation before resuming the remaining RP operation", async () => {
  const f = setup({
    kind: "rp",
    phase: "partial",
    state: "A".repeat(43),
    csrfToken: "B".repeat(43),
    issuer: "https://op.example.invalid",
    resourceOrigin: "https://app.example.invalid",
  });
  expect(
    screen.queryByRole("button", { name: "ログアウトを続ける" }),
  ).toBeNull();
  f.fetcher.mockResolvedValueOnce(
    Response.json({ status: "partial" }, { status: 409 }),
  );
  fireEvent.click(screen.getByRole("button", { name: "状態を確認" }));
  await screen.findByRole("button", { name: "ログアウトを続ける" });
  expect(f.fetcher.mock.calls[0]?.[1]?.method).toBe("GET");
  f.fetcher.mockResolvedValueOnce(
    Response.json({
      status: "signout",
      next: "/bansho/logout/result?state=" + "A".repeat(43),
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "ログアウトを続ける" }));
  await waitFor(() => {
    expect(f.navigate).toHaveBeenCalledWith(
      "/bansho/logout/result?state=" + "A".repeat(43),
    );
  });
});
it("invalidates an in-flight response on pagehide and requires observation after bfcache restore", async () => {
  const f = setup();
  let resolve: ((r: Response) => void) | undefined;
  f.fetcher.mockReturnValueOnce(
    new Promise((r) => {
      resolve = r;
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "ログアウト" }));
  fireEvent(window, new Event("pagehide"));
  expect(f.setHidden).toHaveBeenCalledWith(true);
  const shown = new Event("pageshow");
  Object.defineProperty(shown, "persisted", { value: true });
  fireEvent(window, shown);
  await screen.findByRole("button", { name: "状態を確認" });
  await act(() => {
    resolve?.(
      Response.json({
        status: "ended",
        next: "https://app.example.invalid/bansho/logout/callback?state=public-state",
      }),
    );
    return Promise.resolve();
  });
  expect(f.navigate).not.toHaveBeenCalled();
});
it.each([
  {
    status: 200,
    body: { status: "ended", next: "https://evil.example.invalid" },
  },
  {
    status: 200,
    body: {
      status: "ended",
      next: "https://app.example.invalid/bansho/logout/callback?state=other",
    },
  },
  { status: 200, body: { status: "ended", next: null, extra: true } },
  { status: 503, body: { status: "ended", next: null } },
  { status: 200, body: { status: "prepared", next: null } },
])(
  "rejects contract-invalid success or destination $body",
  async ({ status, body }) => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(body, { status }));
    vi.stubGlobal("fetch", fetcher);
    expect(
      await generalLogout("end", initial, new AbortController().signal),
    ).toEqual({ kind: "unknown" });
  },
);
it.each([
  [403, "LOGOUT_REQUEST_EXPIRED", "expired"],
  [409, "LOGOUT_TARGET_CHANGED", "changed"],
  [400, "INVALID_REQUEST", "invalid"],
] as const)("maps trusted error status %s", async (status, code, kind) => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ error: { code } }, { status })),
  );
  expect(
    await generalLogout("end", initial, new AbortController().signal),
  ).toEqual({ kind });
});
