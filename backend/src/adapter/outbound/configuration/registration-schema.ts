import { sessionOptions } from "../../shared/session-options";
import { z } from "zod";
export const clientSchema = z
  .object({
    clientId: z.string(),
    clientSecretHash: z.string(),
    displayName: z.string(),
    ...sessionOptions.shape,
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
