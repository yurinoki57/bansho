import { z } from "zod";
const csrfToken = z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/u);
const schemas = {
  request: z.strictObject({ kind: z.literal("pending"), csrfToken }),
  verify: z.union([
    z.strictObject({ kind: z.literal("verified"), csrfToken }),
    z.strictObject({ kind: z.enum(["wrong", "expired"]) }),
  ]),
  complete: z.strictObject({
    kind: z.enum(["done", "expired", "invalid", "same"]),
  }),
};
const failure = z.strictObject({ error: z.strictObject({ code: z.string() }) });
type Input =
  | { action: "request"; userId: string }
  | { action: "verify"; code: string }
  | { action: "complete"; password: string };
type Result =
  | z.infer<(typeof schemas)[keyof typeof schemas]>
  | { kind: "network" | "unexpected" | "unavailable" };
export async function reset(
  input: Input,
  proof: string,
  signal: AbortSignal,
): Promise<Result> {
  const { action, ...fields } = input;
  let r: Response;
  try {
    r = await fetch("/password-reset/" + action, {
      method: "POST",
      credentials: "same-origin",
      redirect: "error",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...fields, csrfToken: proof }),
    });
  } catch {
    return { kind: "network" };
  }
  if (
    r.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  ) {
    return { kind: "unexpected" };
  }
  let value: unknown;
  try {
    value = await r.json();
  } catch {
    return { kind: "unexpected" };
  }
  if (r.status !== 200) {
    const err = failure.safeParse(value);
    if (
      err.success &&
      r.status === 403 &&
      err.data.error.code === "INVALID_REQUEST"
    ) {
      return { kind: "expired" };
    }
    if (
      err.success &&
      r.status === 503 &&
      err.data.error.code === "AUTH_UNAVAILABLE"
    ) {
      return { kind: "unavailable" };
    }
    return { kind: "unexpected" };
  }
  const result = schemas[action].safeParse(value);
  return result.success ? result.data : { kind: "unexpected" };
}
