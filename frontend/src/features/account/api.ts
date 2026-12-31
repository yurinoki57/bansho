import { z } from "zod";
export type Failure =
  | "invalid"
  | "expired"
  | "conflict"
  | "incorrect"
  | "limited"
  | "network"
  | "unknown";
export type Result =
  | { kind: "ended" }
  | { kind: "uncertain" }
  | { kind: "changed" }
  | { kind: "saved"; displayName: string }
  | { kind: Failure };
export const nameValid = (value: string): boolean =>
  !/[\p{Cc}\p{Cs}\u2028\u2029]/u.test(value) &&
  value.trim().length > 0 &&
  Array.from(value.trim()).length <= 100;
const saved = z.strictObject({
  displayName: z.string().refine((v) => nameValid(v) && v === v.trim()),
});
const error = z.strictObject({ error: z.strictObject({ code: z.string() }) });
export async function submit(
  path: string,
  input: unknown,
  signal: AbortSignal,
): Promise<Result> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal,
    });
  } catch {
    return { kind: "network" };
  }
  if (
    response.headers
      .get("content-type")
      ?.split(";")[0]
      ?.trim()
      .toLowerCase() !== "application/json"
  ) {
    return { kind: "unknown" };
  }
  let json: unknown;
  try {
    json = await response.json();
  } catch {
    return { kind: "unknown" };
  }
  if (response.status === 200) {
    if (path === "/account/logout" || path === "/account/logout/status") {
      return z.strictObject({ kind: z.literal("ended") }).safeParse(json)
        .success
        ? { kind: "ended" }
        : { kind: "uncertain" };
    }
    if (path === "/account/password") {
      return z.strictObject({ kind: z.literal("changed") }).safeParse(json)
        .success
        ? { kind: "changed" }
        : { kind: "unknown" };
    }
    const data = saved.safeParse(json);
    return data.success
      ? { kind: "saved", displayName: data.data.displayName }
      : { kind: "unknown" };
  }
  const parsed = error.safeParse(json);
  if (!parsed.success) {
    return { kind: "unknown" };
  }
  const code = parsed.data.error.code;
  if (
    path === "/account/password" &&
    response.status === 401 &&
    code === "INCORRECT_PASSWORD"
  ) {
    return { kind: "incorrect" };
  }
  if (
    path === "/account/password" &&
    response.status === 429 &&
    code === "LOGIN_LIMITED"
  ) {
    return { kind: "limited" };
  }
  if (response.status === 400 && code === "INVALID_INPUT") {
    return { kind: "invalid" };
  }
  if (
    (response.status === 401 && code === "EXPIRED") ||
    (response.status === 403 && code === "INVALID_REQUEST")
  ) {
    return { kind: "expired" };
  }
  if (response.status === 409 && code === "CONFLICT") {
    return { kind: "conflict" };
  }
  return { kind: "unknown" };
}
