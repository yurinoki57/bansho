import { z } from "zod";
export type PrepareResponse =
  | {
      readonly kind: "prepared";
      readonly token: string;
      readonly expiresAt: number;
    }
  | { readonly kind: "missing" | "expired" | "unavailable" };
const prepared = z
  .object({
    csrfToken: z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/u),
    expiresAt: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  })
  .strict();
const error = z
  .object({
    error: z
      .object({
        code: z.enum([
          "NOT_AUTHENTICATED",
          "SESSION_EXPIRED",
          "AUTH_UNAVAILABLE",
        ]),
      })
      .strict(),
  })
  .strict();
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
export async function prepareAction(
  signal: AbortSignal,
): Promise<PrepareResponse> {
  try {
    const response = await fetch("/api/admin/action-token", {
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      signal,
    });
    const value = await json(response);
    if (response.status === 200) {
      const parsed = prepared.safeParse(value);
      if (parsed.success && parsed.data.expiresAt > Date.now()) {
        return {
          kind: "prepared",
          token: parsed.data.csrfToken,
          expiresAt: parsed.data.expiresAt,
        };
      }
    }
    const parsed = error.safeParse(value);
    if (parsed.success) {
      const kind = auth(response.status, parsed.data.error.code);
      if (kind) {
        return { kind };
      }
    }
  } catch {
    /* 準備要求の通信失敗は、保存を送らず確認不能にする。 */
  }
  return { kind: "unavailable" };
}
