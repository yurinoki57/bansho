import type { OidcClientRegistry } from "../../domain/oidc-registration";
import type {
  OidcProviderSettings,
  LoadOidcProviderSettingsResult,
} from "../ports/outbound/oidc-provider-settings";
interface PublishedKey {
  readonly kty: "RSA";
  readonly n: string;
  readonly e: string;
  readonly kid: string;
  readonly alg: "RS256";
  readonly use: "sig";
}
export type RegistryResult =
  | {
      readonly kind: "ready";
      readonly issuer: string;
      readonly registry: OidcClientRegistry;
      readonly publicKeys: readonly PublishedKey[];
    }
  | { readonly kind: "unavailable" };
/**
 * OIDCの各公開操作が、同じ発行元・登録クライアント・公開鍵を前提に動くための共通確認を担う。
 * OP一式の完成状態と登録設定・固定issuerに対する要求Originを確認する。
 * 同一設定の静的情報だけを保持し、ユーザー・セッション・トークンの現在の有効性はキャッシュしない。
 */
export class OidcProviderService {
  #loaded: Promise<LoadOidcProviderSettingsResult> | undefined;
  constructor(
    private readonly settings: OidcProviderSettings,
    private readonly implementation: "foundation" | "complete",
  ) {}
  async readRegistry(requestOrigin: string): Promise<RegistryResult> {
    if (this.implementation !== "complete") {
      return { kind: "unavailable" };
    }
    // 同一設定の静的情報だけを保持する。ユーザー・セッション・Introspectionの判断は保持しない。
    this.#loaded ??= this.settings.load().then(
      (result) => {
        if (result.kind === "unavailable") {
          this.#loaded = undefined;
        }
        return result;
      },
      (error: unknown): never => {
        this.#loaded = undefined;
        throw error;
      },
    );
    const settings = await this.#loaded;
    if (
      settings.kind !== "configured" ||
      !settings.issuer.matches(requestOrigin)
    ) {
      return { kind: "unavailable" };
    }
    return {
      kind: "ready",
      issuer: settings.issuer.value,
      registry: settings.registry,
      publicKeys: settings.publicKeys.map((key) => ({
        kty: key.kty,
        n: key.n,
        e: key.e,
        kid: key.kid,
        alg: key.alg,
        use: key.use,
      })),
    };
  }
}
