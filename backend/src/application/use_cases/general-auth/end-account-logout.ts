import type {
  AccountLogout,
  LogoutConfirmation,
  AccountLogoutState,
} from "../../ports/inbound/account-logout";
import type { AccountLogoutStore } from "../../ports/outbound/account-logout-store";
import type { AccountLogoutService } from "../../services/account-logout-service";
/** 現在の一般ログインに限定して配下を終了する。 */
export class EndAccountLogoutUseCase implements AccountLogout {
  constructor(
    private readonly store: Pick<AccountLogoutStore, "end">,
    private readonly service: AccountLogoutService,
  ) {}
  async execute(input: LogoutConfirmation): Promise<AccountLogoutState> {
    const key = this.service.identify(
      input.operationId,
      input.token,
      input.proof,
    );
    if (!key) {
      return "unknown";
    }
    try {
      return (await this.store.end(key)) ? "ended" : "unknown";
    } catch {
      return "unavailable";
    }
  }
}
