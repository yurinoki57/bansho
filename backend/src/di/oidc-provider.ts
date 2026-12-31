import type { CheckOidcAvailability } from "../application/ports/inbound/check-oidc-availability";
import { CheckOidcAvailabilityUseCase } from "../application/use_cases/oidc/check-oidc-availability";
import type { GetOidcDiscovery } from "../application/ports/inbound/get-oidc-discovery";
import type { GetOidcJwks } from "../application/ports/inbound/get-oidc-jwks";
import { OidcProviderService } from "../application/services/oidc-provider-service";
import { GetOidcDiscoveryUseCase } from "../application/use_cases/oidc/get-oidc-discovery";
import { GetOidcJwksUseCase } from "../application/use_cases/oidc/get-oidc-jwks";
import {
  SecretOidcProviderSettings,
  type OidcSecretBindings,
} from "../adapter/outbound/configuration/oidc-provider-settings";

// 実装済みOPでも、明示的な有効化と固定issuer/登録client/鍵の検証を毎回の入口で要求する。
export const OIDC_IMPLEMENTATION: "foundation" | "complete" = "complete";
let cached:
  | {
      readonly bindings: OidcSecretBindings;
      readonly service: OidcProviderService;
    }
  | undefined;
export function assembleOidcProvider(
  bindings: OidcSecretBindings,
): OidcProviderService {
  if (bindings.OIDC_CONFIG === "D1") {
    return new OidcProviderService(
      new SecretOidcProviderSettings(bindings),
      OIDC_IMPLEMENTATION,
    );
  }
  // 最大1設定。Secret/issuer/有効化が変われば新しい読取り境界へ交換する。
  if (
    cached &&
    [
      "PUBLIC_ORIGIN",
      "OIDC_ENABLED",
      "OIDC_LOGOUT_ENABLED",
      "OIDC_CONFIG",
      "OIDC_SIGNING_KEYS",
    ].every(
      (key) =>
        cached?.bindings[key as keyof OidcSecretBindings] ===
        bindings[key as keyof OidcSecretBindings],
    )
  ) {
    return cached.service;
  }
  const snapshot: OidcSecretBindings = Object.freeze({
    PUBLIC_ORIGIN: bindings.PUBLIC_ORIGIN,
    ...(bindings.OIDC_ENABLED === undefined
      ? {}
      : { OIDC_ENABLED: bindings.OIDC_ENABLED }),
    ...(bindings.OIDC_LOGOUT_ENABLED === undefined
      ? {}
      : { OIDC_LOGOUT_ENABLED: bindings.OIDC_LOGOUT_ENABLED }),
    ...(bindings.OIDC_CONFIG === undefined
      ? {}
      : { OIDC_CONFIG: bindings.OIDC_CONFIG }),
    ...(bindings.OIDC_SIGNING_KEYS === undefined
      ? {}
      : { OIDC_SIGNING_KEYS: bindings.OIDC_SIGNING_KEYS }),
  });
  const service = new OidcProviderService(
    new SecretOidcProviderSettings(snapshot),
    OIDC_IMPLEMENTATION,
  );
  cached = { bindings: snapshot, service };
  return service;
}
export function createCheckOidcAvailability(
  bindings: OidcSecretBindings,
): CheckOidcAvailability {
  return new CheckOidcAvailabilityUseCase(assembleOidcProvider(bindings));
}
export function createOidcDiscovery(
  bindings: OidcSecretBindings & { readonly OIDC_LOGOUT_ENABLED?: string },
): GetOidcDiscovery {
  return new GetOidcDiscoveryUseCase(
    assembleOidcProvider(bindings),
    bindings.OIDC_LOGOUT_ENABLED === "true",
  );
}
export function createOidcJwks(bindings: OidcSecretBindings): GetOidcJwks {
  return new GetOidcJwksUseCase(assembleOidcProvider(bindings));
}
