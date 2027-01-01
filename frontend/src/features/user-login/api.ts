import { z } from "zod";
import type { LoginFields } from "./types";
export interface UserLoginSubmission {
  readonly userId: string;
  readonly password: string;
  readonly requestId: string;
  readonly csrfToken: string;
}
export type LoginResponse =
  | { readonly kind: "success"; readonly next: string }
  | { readonly kind: "fields"; readonly fields: LoginFields }
  | {
      readonly kind:
        | "credentials"
        | "expired"
        | "invalid"
        | "limited"
        | "unavailable"
        | "unknown";
    };
const errorSchema = z
  .object({
    error: z
      .object({
        code: z.enum([
          "INVALID_INPUT",
          "INVALID_CREDENTIALS",
          "LOGIN_REQUEST_EXPIRED",
          "INVALID_REQUEST",
          "LOGIN_LIMITED",
          "AUTH_UNAVAILABLE",
        ]),
        fields: z
          .object({
            userId: z.enum(["required", "format"]).optional(),
            password: z.enum(["required", "format"]).optional(),
          })
          .strict()
          .optional(),
      })
      .strict(),
  })
  .strict();
export async function submitUserLogin(
  input: UserLoginSubmission,
  expectedNext: string,
  signal: AbortSignal,
): Promise<LoginResponse> {
  let response: Response;
  try {
    response = await fetch(
      expectedNext === "/account" ? "/account/login" : "/api/user/login",
      {
        method: "POST",
        credentials: "same-origin",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
        signal,
      },
    );
  } catch {
    return { kind: "unknown" };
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
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    return { kind: "unknown" };
  }
  if (response.status === 200) {
    const parsed = z
      .object({ next: z.literal(expectedNext) })
      .strict()
      .safeParse(value);
    return parsed.success
      ? { kind: "success", next: parsed.data.next }
      : { kind: "unknown" };
  }
  const parsed = errorSchema.safeParse(value);
  if (!parsed.success) {
    return { kind: "unknown" };
  }
  const error = parsed.data.error;
  if (error.code !== "INVALID_INPUT" && error.fields !== undefined) {
    return { kind: "unknown" };
  }
  if (
    response.status === 400 &&
    error.code === "INVALID_INPUT" &&
    error.fields &&
    (error.fields.userId || error.fields.password)
  ) {
    return { kind: "fields", fields: error.fields };
  }
  if (response.status === 401 && error.code === "INVALID_CREDENTIALS") {
    return { kind: "credentials" };
  }
  if (response.status === 403 && error.code === "LOGIN_REQUEST_EXPIRED") {
    return { kind: "expired" };
  }
  if (response.status === 403 && error.code === "INVALID_REQUEST") {
    return { kind: "invalid" };
  }
  if (response.status === 429 && error.code === "LOGIN_LIMITED") {
    return { kind: "limited" };
  }
  if (response.status === 503 && error.code === "AUTH_UNAVAILABLE") {
    return { kind: "unavailable" };
  }
  return { kind: "unknown" };
}
