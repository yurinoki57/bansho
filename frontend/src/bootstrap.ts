import { z } from "zod";
const token = z
  .string()
  .regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048](?![\s\S])/u);
const resourceOrigin = z.string().refine((value) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === value;
  } catch {
    return false;
  }
});
const displayName = z
  .string()
  .min(1)
  .max(200)
  .refine((value) => !/[\p{Cc}\p{Cs}]/u.test(value));
const page = z.discriminatedUnion("page", [
  z.strictObject({ page: z.literal("password-reset"), csrfToken: token }),
  z.strictObject({
    page: z.literal("account"),
    operationId: z.uuidv4(),
    logoutToken: token,
    emailStatus: z.enum(["verified", "pending", "empty"]).optional(),
    email: z
      .union([
        z.literal(""),
        z
          .string()
          .max(254)
          .regex(/^[a-zA-Z0-9_+.%'-]+@[a-zA-Z0-9.-]+$/u),
      ])
      .optional(),
    emailRequest: z.union([z.literal(""), z.uuidv4()]).optional(),
    section: z.enum(["email", "home", "profile", "security", "password"]),
    version: z
      .string()
      .regex(/^[1-9][0-9]*$/u)
      .refine((v) => Number.isSafeInteger(Number(v))),
    csrfToken: token,
    userId: z.string().regex(/^[a-z0-9_-]{3,64}$/u),
    displayName,
  }),
  z.strictObject({
    page: z.literal("account-login"),
    requestId: token,
    csrfToken: token,
    reason: z.enum(["", "expired"]),
  }),
  z
    .object({
      page: z.literal("general-logout"),
      operationId: z.uuid(),
      csrfToken: token,
      state: z.string().max(512),
      userId: z.string().max(200),
      displayName,
      resourceOrigin,
      rpBound: z.enum(["true", "false"]),
      alreadyEnded: z.enum(["true", "false"]),
    })
    .strict(),
  z
    .object({
      page: z.literal("general-logout-error"),
      reason: z.enum([
        "absent",
        "expired",
        "invalid",
        "changed",
        "unavailable",
      ]),
    })
    .strict(),
  z
    .object({
      page: z.literal("rp-logout"),
      phase: z.enum([
        "complete",
        "partial",
        "changed",
        "expired",
        "absent",
        "unknown",
        "invalid",
      ]),
      state: z.string().regex(/^(?:[A-Za-z0-9_-]{43})?$/u),
      csrfToken: z.string().regex(/^(?:[A-Za-z0-9_-]{43})?$/u),
      issuer: resourceOrigin,
      resourceOrigin,
    })
    .strict(),
  z
    .object({
      page: z.literal("login"),
      requestId: token,
      csrfToken: token,
      reason: z.enum(["", "expired", "logged-out"]),
    })
    .strict(),
  z
    .object({
      page: z.literal("user-login"),
      displayName,
      resourceOrigin,
      requestId: token,
      csrfToken: token,
      authorizationRequestId: z.uuid(),
      reason: z.enum(["", "expired"]),
    })
    .strict(),
  z
    .object({
      page: z.literal("user-login-expired"),
      displayName,
      resourceOrigin,
    })
    .strict(),
  z.object({ page: z.literal("user-login-invalid") }).strict(),
  z.object({ page: z.literal("user-login-unavailable") }).strict(),
  z
    .object({
      page: z.literal("admin-logout"),
      operationId: z.uuid(),
      csrfToken: token,
      userId: displayName,
    })
    .strict(),
  z
    .object({
      page: z.literal("admin-logout-error"),
      reason: z.enum(["absent", "expired", "invalid", "unavailable"]),
    })
    .strict(),
  z.object({ page: z.literal("admin") }).strict(),
  z.object({ page: z.literal("unavailable") }).strict(),
]);
export type InitialPage = z.infer<typeof page>;
export function readInitialPage(value: unknown): InitialPage | undefined {
  const parsed = page.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}
