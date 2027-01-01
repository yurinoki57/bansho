import { z } from "zod";
import { userSchema } from "./user-contract";
import type { ListedUser } from "./types";
import type { CreateInput, CreateErrors } from "./create-input";
export type CreateResponse =
  | { readonly kind: "created"; readonly user: ListedUser }
  | { readonly kind: "invalid"; readonly fields: CreateErrors }
  | {
      readonly kind:
        | "duplicate"
        | "token-rejected"
        | "missing"
        | "expired"
        | "unavailable"
        | "unknown";
    };
const fields = z
  .object({
    userId: z.enum(["required", "format"]).optional(),
    displayName: z.enum(["required", "format"]).optional(),
    password: z.enum(["required", "format"]).optional(),
  })
  .strict();
const error = z
  .object({
    error: z.object({ code: z.string(), fields: fields.optional() }).strict(),
  })
  .strict();
const created = z.object({ user: userSchema }).strict();
async function json(response: Response): Promise<unknown> {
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
function auth(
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
export async function createUser(
  input: CreateInput,
  token: string,
  signal: AbortSignal,
): Promise<CreateResponse> {
  try {
    const response = await fetch("/api/admin/users", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
      body: JSON.stringify(input),
      signal,
    });
    const value = await json(response);
    if (response.status === 201) {
      const parsed = created.safeParse(value);
      if (
        parsed.success &&
        parsed.data.user.version === 1 &&
        parsed.data.user.userId === input.userId.toLowerCase() &&
        parsed.data.user.displayName === input.displayName.trim()
      ) {
        return { kind: "created", user: { ...parsed.data.user } };
      }
      return { kind: "unknown" };
    }
    const parsed = error.safeParse(value);
    if (!parsed.success) {
      return { kind: "unknown" };
    }
    const body = parsed.data.error;
    if (response.status === 400 && body.code === "INVALID_INPUT") {
      const clean: CreateErrors = {};
      for (const key of ["userId", "displayName", "password"] as const) {
        const issue = body.fields?.[key];
        if (issue) {
          clean[key] = issue;
        }
      }
      return { kind: "invalid", fields: clean };
    }
    if (body.fields !== undefined) {
      return { kind: "unknown" };
    }
    const denied = auth(response.status, body.code);
    if (denied) {
      return { kind: denied };
    }
    if (response.status === 409 && body.code === "USER_ID_CONFLICT") {
      return { kind: "duplicate" };
    }
    if (response.status === 403 && body.code === "INVALID_REQUEST") {
      return { kind: "token-rejected" };
    }
  } catch {
    /* 送信後は中止・通信断・契約外応答から保存失敗を断定しない。 */
  }
  return { kind: "unknown" };
}
