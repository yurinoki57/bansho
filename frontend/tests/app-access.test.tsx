import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { UserManagementPage } from "../src/features/admin-users/UserManagementPage";
const user = {
  id: "11111111-1111-4111-8111-111111111111",
  userId: "sample",
  displayName: "サンプル",
  version: 1,
};
const value = {
  user,
  registryVersion: "a".repeat(64),
  suspended: false,
  apps: [{ clientId: "demo", displayName: "テストアプリ", allowed: false }],
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function open(outcome: string): { writes: unknown[] } {
  const writes: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    async (path: string, init?: RequestInit): Promise<Response> => {
      await Promise.resolve();
      if (path.endsWith("action-token")) {
        return Response.json({
          csrfToken: "A".repeat(43),
          expiresAt: Date.now() + 600000,
        });
      }
      if (init?.method === "PUT") {
        writes.push(init.body);
        if (outcome === "conflict") {
          return Response.json(
            { error: { code: "VERSION_CONFLICT" } },
            { status: 409 },
          );
        }
        if (outcome === "unknown") {
          return Response.json({ ...value, extra: true });
        }
        return Response.json({
          ...value,
          user: { ...user, version: 2 },
          apps: [{ ...value.apps[0], allowed: true }],
        });
      }
      return Response.json(
        path.endsWith("/access") ? value : { users: [user] },
      );
    },
  );
  render(<UserManagementPage onLogin={vi.fn()} />);
  return { writes };
}
async function choose(): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name: "利用権限" }));
  fireEvent.click(await screen.findByLabelText("テストアプリ"));
  fireEvent.click(screen.getByText("変更を確認"));
}
it("確認して戻ると入力を保持し、確定時だけ保存する", async () => {
  const { writes } = open("ok");
  await choose();
  fireEvent.click(screen.getByText("戻る"));
  expect(writes).toHaveLength(0);
  fireEvent.click(screen.getByText("変更を確認"));
  fireEvent.click(screen.getByText("保存する"));
  await screen.findByText("利用権限を保存しました。");
  expect(writes).toEqual([
    JSON.stringify({
      expectedVersion: 1,
      registryVersion: value.registryVersion,
      suspended: false,
      allowedClientIds: ["demo"],
    }),
  ]);
});
it.each([
  ["unknown", "現在の状態を確認"],
  ["conflict", "現在の内容から選び直す"],
])("%s では自動再送せず現在値を読み直す", async (outcome, label) => {
  const { writes } = open(outcome);
  await choose();
  fireEvent.click(screen.getByText("保存する"));
  fireEvent.click(await screen.findByText(label));
  await screen.findByLabelText("テストアプリ");
  expect(writes).toHaveLength(1);
});
