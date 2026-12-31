import { z } from "zod";
import type { ListedUser } from "./types";
export type DeleteResult = {
  readonly kind:
    | "deleted"
    | "conflict"
    | "not-found"
    | "token-rejected"
    | "missing"
    | "expired"
    | "unavailable"
    | "unknown";
};
const failure = z
  .object({ error: z.object({ code: z.string() }).strict() })
  .strict();
export async function deleteUser(
  target: ListedUser,
  token: string,
  signal: AbortSignal,
): Promise<DeleteResult> {
  try {
    const response = await fetch(
      `/api/admin/users/${encodeURIComponent(target.id)}`,
      {
        method: "DELETE",
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
        body: JSON.stringify({ expectedVersion: target.version }),
        signal,
      },
    );
    if (response.status === 204) {
      return { kind: (await response.text()) === "" ? "deleted" : "unknown" };
    }
    if (
      response.headers
        .get("Content-Type")
        ?.split(";", 1)[0]
        ?.trim()
        .toLowerCase() !== "application/json"
    ) {
      return { kind: "unknown" };
    }
    const value: unknown = await response.json();
    const parsed = failure.safeParse(value);
    if (!parsed.success) {
      return { kind: "unknown" };
    }
    const code = parsed.data.error.code;
    if (response.status === 401 && code === "NOT_AUTHENTICATED") {
      return { kind: "missing" };
    }
    if (response.status === 401 && code === "SESSION_EXPIRED") {
      return { kind: "expired" };
    }
    if (response.status === 503 && code === "AUTH_UNAVAILABLE") {
      return { kind: "unavailable" };
    }
    if (response.status === 404 && code === "USER_NOT_FOUND") {
      return { kind: "not-found" };
    }
    if (response.status === 409 && code === "VERSION_CONFLICT") {
      return { kind: "conflict" };
    }
    if (
      (response.status === 403 && code === "INVALID_REQUEST") ||
      (response.status === 400 && code === "INVALID_INPUT")
    ) {
      return { kind: "token-rejected" };
    }
  } catch {
    /* 通信中止や応答消失では削除を取消済みと断定しない。 */
  }
  return { kind: "unknown" };
}
