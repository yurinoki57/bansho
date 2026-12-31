import { z } from "zod";
export const userSchema = z
  .object({
    id: z
      .string()
      .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u),
    userId: z
      .string()
      .min(3)
      .max(64)
      .regex(/^[a-z0-9_-]+$/u),
    displayName: z
      .string()
      .refine(
        (value) =>
          value === value.trim() &&
          !/[\p{Cc}\p{Cs}\u2028\u2029]/u.test(value) &&
          Array.from(value).length >= 1 &&
          Array.from(value).length <= 100,
      ),
    version: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  })
  .strict();
