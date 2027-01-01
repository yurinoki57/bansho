import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { AdminShell } from "../src/shared/AdminShell";
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});
it("restores the dock, collapses its group, and keeps the current form mounted", () => {
  const listener = vi.fn();
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: listener,
    removeEventListener: vi.fn(),
  }));
  localStorage.setItem("bansho.admin.menuPinned", "true");
  render(
    <AdminShell authenticated>
      <input aria-label="入力中" />
    </AdminShell>,
  );
  const field = screen.getByLabelText("入力中");
  const group = screen.getByRole("button", { name: "ユーザーと権限" });
  fireEvent.click(group);
  expect(group.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(screen.getByRole("button", { name: "管理メニューを閉じる" }));
  expect(localStorage.getItem("bansho.admin.menuPinned")).toBe("false");
  expect(screen.getByLabelText("入力中")).toBe(field);
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "管理メニューを開く" }),
  );
});
it("omits navigation and logout while access is unconfirmed", () => {
  render(<AdminShell authenticated={false}>状態確認</AdminShell>);
  expect(screen.queryByRole("navigation")).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
});
