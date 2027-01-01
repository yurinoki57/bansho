import { z } from "zod";
export interface LogoutOperation {
  readonly operationId: string;
  readonly csrfToken: string;
  readonly userId: string;
}
export type LogoutResult = {
  readonly kind:
    | "ended"
    | "prepared"
    | "cancelled"
    | "expired"
    | "changed"
    | "invalid"
    | "unknown";
};
const ended = z
  .object({ status: z.literal("ended"), next: z.literal("/admin/login") })
  .strict();
const observed = z.object({ status: z.enum(["prepared", "ended"]) }).strict();
const cancelled = z.object({ status: z.literal("cancelled") }).strict();
const failure = z
  .object({ error: z.object({ code: z.string() }).strict() })
  .strict();
/** 同一Originの管理ログアウトAPIだけを呼び、未知の結果を成功や未実行へ読み替えない。 */
export async function adminLogout(
  action: "end" | "status" | "cancel",
  operation: LogoutOperation,
  signal: AbortSignal,
): Promise<LogoutResult> {
  try {
    const response = await fetch(
      action === "end" ? "/api/admin/logout" : "/api/admin/logout/" + action,
      {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operationId: operation.operationId,
          csrfToken: operation.csrfToken,
        }),
        signal,
      },
    );
    if (
      !/^application\/json(?:;\s*charset=utf-8)?$/iu.test(
        response.headers.get("Content-Type") ?? "",
      )
    ) {
      return { kind: "unknown" };
    }
    const value: unknown = await response.json();
    if (response.status === 200) {
      if (action === "end" && ended.safeParse(value).success) {
        return { kind: "ended" };
      }
      if (action === "cancel" && cancelled.safeParse(value).success) {
        return { kind: "cancelled" };
      }
      const parsed = observed.safeParse(value);
      if (action === "status" && parsed.success) {
        return { kind: parsed.data.status };
      }
      return { kind: "unknown" };
    }
    const parsed = failure.safeParse(value);
    if (parsed.success) {
      const code = parsed.data.error.code;
      if (response.status === 403 && code === "LOGOUT_REQUEST_EXPIRED") {
        return { kind: "expired" };
      }
      if (response.status === 409 && code === "LOGOUT_TARGET_CHANGED") {
        return { kind: "changed" };
      }
      if (
        (response.status === 400 || response.status === 403) &&
        code === "INVALID_REQUEST"
      ) {
        return { kind: "invalid" };
      }
    }
  } catch {
    /* 中断や応答消失は終了が取り消されたことを意味しない。 */
  }
  return { kind: "unknown" };
}
