import { createHash } from "node:crypto";
import { z } from "zod";
import { catalog, type Catalog } from "../../../domain/app-registry";
import { OidcIssuer } from "../../../domain/oidc-registration";
import { parseStrictJson } from "../../shared/strict-json";
import { clientSchema, configurationSchema } from "./registration-schema";
export const digest = (text: string): string =>
  createHash("sha256").update(text).digest("hex");
const entries = z
  .array(
    z.strictObject({
      client: clientSchema,
      version: z.int().nonnegative(),
      hash: z.string(),
    }),
  )
  .max(8);
export function migrateCatalog(
  origin: string,
  config: string,
  logout: boolean,
): Catalog | undefined {
  const issuer = OidcIssuer.create(origin);
  if (!issuer) {
    return undefined;
  }
  const clients = configurationSchema.parse(parseStrictJson(config, 16384));
  return catalog(
    issuer,
    1,
    clients.map((client) => ({ client, version: 0 })),
    logout,
    digest,
  );
}
export function decodeCatalog(
  value: unknown,
  origin: string,
  logout: boolean,
): Catalog | undefined {
  const row = z
    .object({
      revision: z.int().positive(),
      issuer: z.literal(origin),
      entries: z.string(),
    })
    .parse(value);
  const issuer = OidcIssuer.create(origin);
  if (!issuer) {
    return undefined;
  }
  const rows = entries.parse(parseStrictJson(row.entries, 32768));
  const result = catalog(issuer, row.revision, rows, logout, digest);
  if (!result || result.entries.some((e, i) => e.hash !== rows[i]?.hash)) {
    return undefined;
  }
  return result;
}
export async function readCatalog(
  db: D1Database,
  origin: string,
  logout: boolean,
): Promise<Catalog | undefined> {
  return decodeCatalog(
    await db
      .prepare(
        "SELECT issuer,revision,entries FROM app_registry WHERE singleton=1 AND NOT EXISTS (SELECT 1 FROM json_each(entries) e JOIN app_operation o ON o.removed_id=json_extract(e.value,'$.client.clientId'))",
      )
      .first(),
    origin,
    logout,
  );
}
