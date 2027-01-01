import { createHash } from "node:crypto";
import { configurationSchema } from "./registration-schema";
import { readCatalog } from "./managed-registry";
import {
  OidcClientRegistration,
  OidcClientRegistry,
  OidcIssuer,
} from "../../../domain/oidc-registration";
import type {
  OidcProviderSettings,
  LoadOidcProviderSettingsResult,
} from "../../../application/ports/outbound/oidc-provider-settings";
import { JoseOidcSigningKeys } from "../crypto/oidc-signing-keys";
import { parseStrictJson } from "../../shared/strict-json";
export interface OidcSecretBindings {
  readonly DB?: D1Database;
  readonly PUBLIC_ORIGIN: string;
  readonly OIDC_LOGOUT_ENABLED?: string;
  readonly OIDC_ENABLED?: string;
  readonly OIDC_CONFIG?: string;
  readonly OIDC_SIGNING_KEYS?: string;
}
// 登録は毎回読み直し、署名鍵の検証結果だけを同じ鍵設定の間再利用する。
let verified:
  { raw: string; keys: Promise<JoseOidcSigningKeys | undefined> } | undefined;
/** Worker Secretを検証し、秘密鍵を返さず登録情報と公開鍵だけを公開する。 */
export class SecretOidcProviderSettings implements OidcProviderSettings {
  readonly #bindings: OidcSecretBindings;
  constructor(bindings: OidcSecretBindings) {
    this.#bindings = bindings;
  }
  async load(): Promise<LoadOidcProviderSettingsResult> {
    const raw = this.#bindings;
    if (
      raw.OIDC_ENABLED !== "true" ||
      !raw.OIDC_CONFIG ||
      !raw.OIDC_SIGNING_KEYS
    ) {
      return { kind: "unavailable" };
    }
    try {
      const issuer = OidcIssuer.create(raw.PUBLIC_ORIGIN);
      if (!issuer) {
        return { kind: "unavailable" };
      }
      let registry: OidcClientRegistry | undefined;
      if (raw.OIDC_CONFIG === "D1") {
        if (!raw.DB) {
          return { kind: "unavailable" };
        }
        registry = (
          await readCatalog(
            raw.DB,
            raw.PUBLIC_ORIGIN,
            raw.OIDC_LOGOUT_ENABLED === "true",
          )
        )?.registry;
      } else {
        const inputs = configurationSchema.parse(
          parseStrictJson(raw.OIDC_CONFIG, 16384),
        );
        const clients: OidcClientRegistration[] = [];
        for (const input of inputs) {
          const client = OidcClientRegistration.create(issuer, input);
          if (!client) {
            return { kind: "unavailable" };
          }
          clients.push(client);
        }
        registry = OidcClientRegistry.create(
          issuer,
          clients,
          raw.OIDC_LOGOUT_ENABLED === "true",
          (value) => createHash("sha256").update(value).digest("hex"),
        );
      }
      if (!registry) {
        return { kind: "unavailable" };
      }
      if (verified?.raw !== raw.OIDC_SIGNING_KEYS) {
        verified = {
          raw: raw.OIDC_SIGNING_KEYS,
          keys: JoseOidcSigningKeys.load(raw.OIDC_SIGNING_KEYS),
        };
      }
      const keys = await verified.keys;
      if (!keys) {
        return { kind: "unavailable" };
      }
      return {
        kind: "configured",
        issuer,
        registry,
        publicKeys: keys.publicKeys.map((key) => ({
          kty: key.kty,
          n: key.n,
          e: key.e,
          kid: key.kid,
          alg: key.alg,
          use: key.use,
        })),
      };
    } catch {
      return { kind: "unavailable" };
    }
  }
}
