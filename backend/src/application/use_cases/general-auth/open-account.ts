import type {
  OpenAccount,
  AccountView,
} from "../../ports/inbound/open-account";
import type { AccountQueries } from "../../ports/outbound/account-queries";
import type { AccountLoginRepository } from "../../ports/outbound/account-login-repository";
import type { AuthTokens } from "../../ports/outbound/auth-tokens";
/** 管理ログインやアプリ別の利用許可を本人確認に使用しない。 */
export class OpenAccountUseCase implements OpenAccount {
  constructor(
    private readonly accounts: AccountQueries,
    private readonly requests: AccountLoginRepository,
    private readonly tokens: AuthTokens,
  ) {}
  async execute(sessionToken: string | undefined): Promise<AccountView> {
    try {
      const hash = sessionToken && this.tokens.hash(sessionToken);
      if (hash) {
        const account = await this.accounts.find(hash);
        if (account) {
          return {
            kind: "account",
            userId: account.userId,
            displayName: account.displayName,
            email: account.email,
            emailRequest: account.emailRequest,
            version: account.version,
          };
        }
      }
      const browser = this.tokens.create(),
        request = this.tokens.create(),
        csrf = this.tokens.create();
      if (
        !(await this.requests.create({
          requestHash: request.hash,
          browserHash: browser.hash,
          csrfHash: csrf.hash,
        }))
      ) {
        return { kind: "unavailable" };
      }
      return {
        kind: "login",
        browserToken: browser.value,
        requestId: request.value,
        csrfToken: csrf.value,
        expired: sessionToken !== undefined,
      };
    } catch {
      return { kind: "unavailable" };
    }
  }
}
