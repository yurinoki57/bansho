import type { AuthTokens } from "../ports/outbound/auth-tokens";
import type { AccountLogoutKey } from "../ports/outbound/account-logout-store";
/** 認証情報の元値は失効記録に残さない。 */
export class AccountLogoutService {
  constructor(private readonly tokens: AuthTokens) {}
  identify(
    operationId: string,
    token: string,
    proof: string,
  ): AccountLogoutKey | undefined {
    const sessionHash = this.tokens.hash(token),
      proofHash = this.tokens.hash(proof);
    return sessionHash && proofHash
      ? { operationId, sessionHash, proofHash }
      : undefined;
  }
}
