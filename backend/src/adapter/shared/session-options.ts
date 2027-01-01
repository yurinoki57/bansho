import { z } from "zod";
export const sessionOptions = z.strictObject({
  browserContinuation: z.boolean().optional(),
  sessionPolicy: z
    .object({
      idleSeconds: z.int().min(1).max(259200),
      absoluteSeconds: z.int().min(1).max(31536000).optional(),
    })
    .strict()
    .optional(),
  defaultMaxAge: z.int().min(0).max(43200).optional(),
});
