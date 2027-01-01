import type { IndividualLogout } from "../../ports/inbound/individual-logout";
import type { IndividualLogoutStore } from "../../ports/outbound/individual-logout";
import type { AuthTokens } from "../../ports/outbound/auth-tokens";
import type { OidcProviderService } from "../../services/oidc-provider-service";
import type { OidcClientAuthenticationService } from "../../services/oidc-client-authentication-service";
/** 依頼元を登録単位で認証し、本人が確定した一件だけを終了または照会する。 */
export class IndividualLogoutUseCase implements IndividualLogout {
  constructor(
    private readonly provider: OidcProviderService,
    private readonly clients: OidcClientAuthenticationService,
    private readonly tokens: AuthTokens,
    private readonly store: IndividualLogoutStore,
  ) {}
  async execute(
    input: Parameters<IndividualLogout["execute"]>[0],
  ): ReturnType<IndividualLogout["execute"]> {
    const settings = await this.provider.readRegistry(input.requestOrigin);
    if (settings.kind !== "ready" || !settings.registry.supportsLogout()) {
      return "temporarily_unavailable";
    }
    const client = settings.registry.find(input.clientId);
    if (
      !client ||
      !this.clients.authenticate(client, {
        clientId: input.clientId,
        secret: input.clientSecret,
      })
    ) {
      return "invalid_client";
    }
    const binding = settings.registry.bindings.find(
      (b) => b.clientId === input.clientId,
    );
    if (!binding) {
      return "temporarily_unavailable";
    }
    const proofHash = this.tokens.hash(input.proof);
    if (
      !proofHash ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(
        input.operationId,
      )
    ) {
      return "invalid_request";
    }
    const proof = {
      operationId: input.operationId,
      clientId: input.clientId,
      registrationHash: binding.registrationHash,
      proofHash,
    };
    if (input.kind === "status") {
      return this.store.status(proof);
    }
    const tokenHash = this.tokens.hash(input.token);
    if (!tokenHash || tokenHash === proofHash) {
      return "invalid_request";
    }
    const outcome = await this.store.end({
      ...proof,
      tokenHash,
      audience: binding.audience,
    });
    return outcome === "unknown" ? "conflict" : outcome;
  }
}
