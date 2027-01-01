import { z } from "zod";
import { userSchema } from "./user-contract";
import type { ListedUser } from "./types";
export interface Access {
  readonly user: ListedUser;
  readonly suspended: boolean;
  readonly registryVersion: string;
  readonly apps: readonly {
    readonly clientId: string;
    readonly displayName: string;
    readonly allowed: boolean;
  }[];
}
const snapshot = z
  .object({
    user: userSchema,
    suspended: z.boolean(),
    registryVersion: z.string().regex(/^[0-9a-f]{64}$/u),
    apps: z
      .array(
        z
          .object({
            clientId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/u),
            displayName: z
              .string()
              .refine(
                (v) =>
                  Array.from(v).length <= 100 &&
                  v.length > 0 &&
                  !/[\p{Cc}\p{Cs}]/u.test(v),
              ),
            allowed: z.boolean(),
          })
          .strict(),
      )
      .max(8),
  })
  .strict();
const failure = z
  .object({ error: z.object({ code: z.string() }).strict() })
  .strict();
export type AccessResponse =
  | { readonly kind: "ok"; readonly value: Access }
  | {
      readonly kind:
        | "missing"
        | "expired"
        | "failed"
        | "conflict"
        | "unknown"
        | "not-found"
        | "token";
    };
export async function requestAccess(
  id: string,
  signal: AbortSignal,
  write?: { readonly token: string; readonly draft: Access },
): Promise<AccessResponse> {
  const fallback = write ? "unknown" : "failed";
  try {
    const response = await fetch(
      "/api/admin/users/" + encodeURIComponent(id) + "/access",
      {
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        signal,
        ...(write
          ? {
              method: "PUT",
              headers: {
                "Content-Type": "application/json",
                "X-CSRF-Token": write.token,
              },
              body: JSON.stringify({
                expectedVersion: write.draft.user.version,
                registryVersion: write.draft.registryVersion,
                suspended: write.draft.suspended,
                allowedClientIds: write.draft.apps
                  .filter((a) => a.allowed)
                  .map((a) => a.clientId),
              }),
            }
          : {}),
      },
    );
    if (
      response.headers
        .get("content-type")
        ?.split(";")[0]
        ?.trim()
        .toLowerCase() !== "application/json"
    ) {
      return { kind: fallback };
    }
    const body: unknown = await response.json();
    if (response.status === 200) {
      const parsed = snapshot.safeParse(body);
      if (!parsed.success || parsed.data.user.id !== id) {
        return { kind: fallback };
      }
      const v = parsed.data;
      if (new Set(v.apps.map((a) => a.clientId)).size !== v.apps.length) {
        return { kind: fallback };
      }
      if (
        write &&
        (v.user.version !== write.draft.user.version + 1 ||
          v.registryVersion !== write.draft.registryVersion ||
          v.suspended !== write.draft.suspended ||
          v.apps.length !== write.draft.apps.length ||
          v.apps.some(
            (a) =>
              !write.draft.apps.some(
                (b) => a.clientId === b.clientId && a.allowed === b.allowed,
              ),
          ))
      ) {
        return { kind: "unknown" };
      }
      return {
        kind: "ok",
        value: {
          user: { ...v.user },
          apps: v.apps.map((a) => ({ ...a })),
          registryVersion: v.registryVersion,
          suspended: v.suspended,
        },
      };
    }
    const code = failure.safeParse(body).data?.error.code;
    if (response.status === 401 && code === "NOT_AUTHENTICATED") {
      return { kind: "missing" };
    }
    if (response.status === 401 && code === "SESSION_EXPIRED") {
      return { kind: "expired" };
    }
    if (response.status === 404 && code === "USER_NOT_FOUND") {
      return { kind: "not-found" };
    }
    if (response.status === 409 && code === "VERSION_CONFLICT") {
      return { kind: "conflict" };
    }
    if (response.status === 403 && code === "INVALID_REQUEST") {
      return { kind: "token" };
    }
    return { kind: fallback };
  } catch {
    return { kind: fallback };
  }
}
