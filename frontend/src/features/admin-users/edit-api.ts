import { z } from "zod";
import { userSchema } from "./user-contract";
import type { ListedUser } from "./types";
export interface EditInput {
  readonly userId: string;
  readonly displayName: string;
}
export type EditErrors = Partial<
  Record<keyof EditInput, "required" | "format">
>;
export type EditResult =
  | { readonly kind: "updated"; readonly user: ListedUser }
  | { readonly kind: "invalid"; readonly fields: EditErrors }
  | {
      readonly kind:
        | "duplicate"
        | "conflict"
        | "not-found"
        | "token-rejected"
        | "missing"
        | "expired"
        | "unavailable"
        | "unknown";
    };
const envelope = z.object({ user: userSchema }).strict();
const failure = z
  .object({
    error: z
      .object({
        code: z.string(),
        fields: z
          .object({
            userId: z.enum(["required", "format"]).optional(),
            displayName: z.enum(["required", "format"]).optional(),
          })
          .strict()
          .optional(),
      })
      .strict(),
  })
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
export async function updateUser(
  target: ListedUser,
  input: EditInput,
  token: string,
  signal: AbortSignal,
): Promise<EditResult> {
  try {
    const response = await fetch(
      `/api/admin/users/${encodeURIComponent(target.id)}`,
      {
        method: "PATCH",
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
        body: JSON.stringify({ ...input, expectedVersion: target.version }),
        signal,
      },
    );
    const value = await body(response);
    if (response.status === 200) {
      const parsed = envelope.safeParse(value);
      return parsed.success &&
        parsed.data.user.id === target.id &&
        parsed.data.user.version === target.version + 1 &&
        parsed.data.user.userId === input.userId.toLowerCase() &&
        parsed.data.user.displayName === input.displayName.trim()
        ? { kind: "updated", user: { ...parsed.data.user } }
        : { kind: "unknown" };
    }
    const parsed = failure.safeParse(value);
    if (!parsed.success) {
      return { kind: "unknown" };
    }
    const { code, fields } = parsed.data.error;
    if (response.status === 400 && code === "INVALID_INPUT") {
      const clean: EditErrors = {};
      for (const key of ["userId", "displayName"] as const) {
        const issue = fields?.[key];
        if (issue) {
          clean[key] = issue;
        }
      }
      return { kind: "invalid", fields: clean };
    }
    if (fields !== undefined) {
      return { kind: "unknown" };
    }
    const kind = denied(response.status, code);
    if (kind) {
      return { kind };
    }
    if (response.status === 409 && code === "USER_ID_CONFLICT") {
      return { kind: "duplicate" };
    }
    if (response.status === 409 && code === "VERSION_CONFLICT") {
      return { kind: "conflict" };
    }
    if (response.status === 404 && code === "USER_NOT_FOUND") {
      return { kind: "not-found" };
    }
    if (response.status === 403 && code === "INVALID_REQUEST") {
      return { kind: "token-rejected" };
    }
  } catch {
    /* 中止と応答消失は保存取消しを証明しない。 */
  }
  return { kind: "unknown" };
}
