import { z } from "zod";
export const clientSchema = z
  .object({
    clientId: z.string(),
    clientSecretHash: z.string(),
    displayName: z.string(),
    browserContinuation: z.boolean().optional(),
    sessionPolicy: z
      .object({
        idleSeconds: z.int().min(1).max(259200),
        absoluteSeconds: z.int().min(1).max(31536000).optional(),
      })
      .strict()
      .optional(),
    defaultMaxAge: z.int().min(0).max(43200).optional(),
    redirectUri: z.string().optional(),
    redirectUris: z.array(z.string()).optional(),
    resourceOrigin: z.string(),
    resourceAudience: z.string(),
    postLogoutRedirectUris: z.array(z.string()).optional(),
  })
  .strict();
export const configurationSchema = z.union([
  clientSchema.transform((client) => [client]),
  z
    .object({
      version: z.literal(2),
      clients: z.array(clientSchema).min(1).max(8),
    })
    .strict()
    .transform((config) => config.clients),
]);
