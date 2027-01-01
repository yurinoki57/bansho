import { z } from "zod";
import type { GeneralLogoutInitial, GeneralLogoutResult } from "./types";
const opSuccess = z
  .object({
    status: z.enum(["prepared", "ended"]),
    next: z.string().nullable(),
  })
  .strict();
const cancelled = z.object({ status: z.literal("cancelled") }).strict();
const rpSuccess = z
  .object({
    status: z.enum([
      "complete",
      "partial",
      "changed",
      "expired",
      "not-ended",
      "not-cancelled",
      "pending",
      "limit",
      "absent",
      "unknown",
    ]),
  })
  .strict();
const signout = z
  .object({ status: z.literal("signout"), next: z.string() })
  .strict();
const failure = z
  .object({ error: z.object({ code: z.string() }).strict() })
  .strict();
function destination(
  value: string | null,
  state: string,
  resource: string,
): boolean {
  return (
    value === null ||
    value ===
      resource +
        "/bansho/logout/callback" +
        (state === "" ? "" : "?state=" + encodeURIComponent(state))
  );
}
/** OPとRPの固定APIを所有し、同じ操作の結果と事前登録済みの転送先だけを画面へ返す。HTTP失敗・中断・不正な応答から完了を推測しない。 */
export async function generalLogout(
  action: "end" | "status" | "cancel" | "continue",
  initial: GeneralLogoutInitial,
  signal: AbortSignal,
): Promise<GeneralLogoutResult> {
  if (initial.kind === "error") {
    return { kind: "invalid" };
  }
  const isOp = initial.kind === "op",
    o = isOp ? initial.operation : undefined;
  if (
    (isOp && action === "continue") ||
    (!isOp && action !== "status" && action !== "continue")
  ) {
    return { kind: "invalid" };
  }
  const state = isOp ? initial.operation.state : initial.state;
  const path = isOp
    ? action === "end"
      ? "/api/user/logout"
      : "/api/user/logout/" + action
    : action === "status"
      ? "/bansho/logout/result?state=" + encodeURIComponent(state)
      : "/bansho/logout/continue";
  try {
    const response = await fetch(path, {
      method: !isOp && action === "status" ? "GET" : "POST",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      ...(!isOp && action === "status"
        ? {}
        : {
            body: JSON.stringify(
              o
                ? {
                    operationId: o.operationId,
                    csrfToken: o.csrfToken,
                    ...(action !== "cancel" && o.state !== ""
                      ? { state: o.state }
                      : {}),
                  }
                : {
                    state,
                    csrfToken: initial.kind === "rp" ? initial.csrfToken : "",
                  },
            ),
          }),
      signal,
    });
    if (
      !/^application\/json(?:;\s*charset=utf-8)?$/iu.test(
        response.headers.get("Content-Type") ?? "",
      )
    ) {
      return { kind: "unknown" };
    }
    const raw: unknown = await response.json();
    if (isOp) {
      if (
        response.status === 200 &&
        action === "cancel" &&
        cancelled.safeParse(raw).success
      ) {
        return { kind: "cancelled" };
      }
      const value = opSuccess.safeParse(raw);
      if (
        response.status === 200 &&
        action !== "cancel" &&
        value.success &&
        (action !== "end" || value.data.status === "ended") &&
        destination(value.data.next, state, initial.operation.resourceOrigin)
      ) {
        return { kind: value.data.status, next: value.data.next };
      }
      const error = failure.safeParse(raw);
      if (error.success) {
        if (
          response.status === 409 &&
          error.data.error.code === "LOGOUT_TARGET_CHANGED"
        ) {
          return { kind: "changed" };
        }
        if (
          response.status === 403 &&
          error.data.error.code === "LOGOUT_REQUEST_EXPIRED"
        ) {
          return { kind: "expired" };
        }
        if (
          [400, 403].includes(response.status) &&
          error.data.error.code === "INVALID_REQUEST"
        ) {
          return { kind: "invalid" };
        }
      }
    } else {
      const value = rpSuccess.safeParse(raw),
        signed = signout.safeParse(raw);
      if (
        response.status === 200 &&
        action === "continue" &&
        signed.success &&
        signed.data.next ===
          "/bansho/logout/result?state=" + encodeURIComponent(state)
      ) {
        return { kind: "signout", next: signed.data.next };
      }
      if (value.success) {
        const status = value.data.status;
        if (response.status === 200 && status === "complete") {
          return { kind: "complete" };
        }
        if (response.status === 409 && status === "partial") {
          return { kind: "remaining" };
        }
        if (response.status === 409 && status === "changed") {
          return { kind: "changed" };
        }
        if (response.status === 403 && status === "expired") {
          return { kind: "expired" };
        }
      }
    }
  } catch {
    /* 応答消失時の破壊的な自動再送をしない。 */
  }
  return { kind: "unknown" };
}
