import { z } from "zod";
import { userSchema } from "./user-contract";
import type { ListedUser } from "./types";
export type TargetResult =
  | { readonly kind: "found"; readonly user: ListedUser }
  | {
      readonly kind:
        "not-found" | "missing" | "expired" | "unavailable" | "load-error";
    };
const envelope = z.object({ user: userSchema }).strict();
const failure = z
  .object({ error: z.object({ code: z.string() }).strict() })
  .strict();
async function body(response: Response): Promise<unknown> {
  if (
    response.headers
      .get("Content-Type")
      ?.split(";", 1)[0]
      ?.trim()
      .toLowerCase() !== "application/json"
  ) {
    return undefined;
  }
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}
function denied(
  status: number,
  code: string,
): "missing" | "expired" | "unavailable" | undefined {
  if (status === 401 && code === "NOT_AUTHENTICATED") {
    return "missing";
  }
  if (status === 401 && code === "SESSION_EXPIRED") {
    return "expired";
  }
  if (status === 503 && code === "AUTH_UNAVAILABLE") {
    return "unavailable";
  }
  return undefined;
}
export async function fetchTarget(
  id: string,
  signal: AbortSignal,
): Promise<TargetResult> {
  try {
    const response = await fetch(`/api/admin/users/${encodeURIComponent(id)}`, {
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      signal,
    });
    const value = await body(response);
    if (response.status === 200) {
      const parsed = envelope.safeParse(value);
      return parsed.success && parsed.data.user.id === id
        ? { kind: "found", user: { ...parsed.data.user } }
        : { kind: "load-error" };
    }
    const parsed = failure.safeParse(value);
    if (parsed.success) {
      const code = parsed.data.error.code;
      const kind = denied(response.status, code);
      if (kind) {
        return { kind };
      }
      if (response.status === 404 && code === "USER_NOT_FOUND") {
        return { kind: "not-found" };
      }
    }
  } catch {
    /* 取得失敗から対象の消失を断定しない。 */
  }
  return { kind: "load-error" };
}
