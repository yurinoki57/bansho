import { z } from "zod";
import type { ListedUser } from "./types";
import { userSchema } from "./user-contract";
export type UserListResponse =
  | { readonly kind: "listed"; readonly users: readonly ListedUser[] }
  | {
      readonly kind:
        | "missing"
        | "expired"
        | "unavailable"
        | "rejected"
        | "network-failure"
        | "invalid-response"
        | "aborted";
    };
const list = z.object({ users: z.array(userSchema) }).strict();
const error = z
  .object({
    error: z
      .object({
        code: z.enum([
          "NOT_AUTHENTICATED",
          "SESSION_EXPIRED",
          "AUTH_UNAVAILABLE",
          "INVALID_REQUEST",
        ]),
      })
      .strict(),
  })
  .strict();
export async function fetchUsers(
  signal: AbortSignal,
): Promise<UserListResponse> {
  let response: Response;
  try {
    response = await fetch("/api/admin/users", {
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      signal,
    });
  } catch {
    return { kind: signal.aborted ? "aborted" : "network-failure" };
  }
  if (
    response.headers
      .get("Content-Type")
      ?.split(";", 1)[0]
      ?.trim()
      .toLowerCase() !== "application/json"
  ) {
    return { kind: "invalid-response" };
  }
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    return { kind: signal.aborted ? "aborted" : "invalid-response" };
  }
  if (response.status === 200) {
    const parsed = list.safeParse(value);
    if (!parsed.success) {
      return { kind: "invalid-response" };
    }
    const seen = new Set<string>();
    let previous: string | undefined;
    for (const entry of parsed.data.users) {
      if (
        seen.has(entry.id) ||
        (previous !== undefined && previous >= entry.userId)
      ) {
        return { kind: "invalid-response" };
      }
      seen.add(entry.id);
      previous = entry.userId;
    }
    return {
      kind: "listed",
      users: parsed.data.users.map((entry) => ({
        id: entry.id,
        userId: entry.userId,
        displayName: entry.displayName,
        version: entry.version,
      })),
    };
  }
  const parsed = error.safeParse(value);
  if (!parsed.success) {
    return { kind: "invalid-response" };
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
  if (response.status === 403 && code === "INVALID_REQUEST") {
    return { kind: "rejected" };
  }
  return { kind: "invalid-response" };
}
