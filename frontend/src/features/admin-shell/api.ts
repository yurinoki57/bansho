import { z } from "zod";
export type SessionResponse =
  | { readonly kind: "active" }
  | { readonly kind: "missing" }
  | { readonly kind: "expired" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "network-failure" }
  | { readonly kind: "invalid-response" }
  | { readonly kind: "aborted" };
const active = z
  .object({ authenticated: z.literal(true), kind: z.literal("admin") })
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
export async function checkSession(
  signal: AbortSignal,
): Promise<SessionResponse> {
  let response: Response;
  try {
    response = await fetch("/api/admin/session", {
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
    return { kind: "invalid-response" };
  }
  if (response.status === 200) {
    return active.safeParse(value).success
      ? { kind: "active" }
      : { kind: "invalid-response" };
  }
  const parsed = error.safeParse(value);
  if (!parsed.success) {
    return { kind: "invalid-response" };
  }
  if (
    response.status === 401 &&
    parsed.data.error.code === "NOT_AUTHENTICATED"
  ) {
    return { kind: "missing" };
  }
  if (response.status === 401 && parsed.data.error.code === "SESSION_EXPIRED") {
    return { kind: "expired" };
  }
  if (
    response.status === 503 &&
    parsed.data.error.code === "AUTH_UNAVAILABLE"
  ) {
    return { kind: "unavailable" };
  }
  return { kind: "invalid-response" };
}
