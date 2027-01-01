import { z } from "zod";
import type { RequiredFields } from "../../shared/login-input";
export interface LoginSubmission {
  readonly userId: string;
  readonly password: string;
  readonly requestId: string;
  readonly csrfToken: string;
}
export type LoginResponse =
  | { readonly kind: "success" }
  | { readonly kind: "credentials" }
  | { readonly kind: "required"; readonly fields: RequiredFields }
  | { readonly kind: "reopen" }
  | { readonly kind: "limited" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "network-failure" }
  | { readonly kind: "invalid-response" }
  | { readonly kind: "aborted" };
const success = z.object({ next: z.literal("/admin") }).strict();
const error = z
  .object({
    error: z
      .object({
        code: z.enum([
          "INVALID_INPUT",
          "INVALID_CREDENTIALS",
          "INVALID_REQUEST",
          "BODY_TOO_LARGE",
          "UNSUPPORTED_MEDIA_TYPE",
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
export async function submitLogin(
  input: LoginSubmission,
  signal: AbortSignal,
): Promise<LoginResponse> {
  let response: Response;
  try {
    response = await fetch("/api/admin/login", {
      method: "POST",
      credentials: "same-origin",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: input.userId,
        password: input.password,
        requestId: input.requestId,
        csrfToken: input.csrfToken,
      }),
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
    return success.safeParse(value).success
      ? { kind: "success" }
      : { kind: "invalid-response" };
  }
  const parsed = error.safeParse(value);
  if (!parsed.success) {
    return { kind: "invalid-response" };
  }
  const body = parsed.data.error;
  if (body.code !== "INVALID_INPUT" && body.fields !== undefined) {
    return { kind: "invalid-response" };
  }
  switch (response.status) {
    case 400: {
      if (body.code !== "INVALID_INPUT") {
        break;
      }
      const fields: { userId?: "required"; password?: "required" } = {};
      if (body.fields?.userId === "required") {
        fields.userId = "required";
      }
      if (body.fields?.password === "required") {
        fields.password = "required";
      }
      return fields.userId || fields.password
        ? { kind: "required", fields }
        : { kind: "credentials" };
    }
    case 401:
      if (body.code === "INVALID_CREDENTIALS") {
        return { kind: "credentials" };
      }
      break;
    case 403:
      if (body.code === "INVALID_REQUEST") {
        return { kind: "reopen" };
      }
      break;
    case 429:
      if (body.code === "LOGIN_LIMITED") {
        return { kind: "limited" };
      }
      break;
    case 413:
      if (body.code === "BODY_TOO_LARGE") {
        return { kind: "unavailable" };
      }
      break;
    case 415:
      if (body.code === "UNSUPPORTED_MEDIA_TYPE") {
        return { kind: "unavailable" };
      }
      break;
    case 503:
      if (body.code === "AUTH_UNAVAILABLE") {
        return { kind: "unavailable" };
      }
      break;
  }
  return { kind: "invalid-response" };
}
