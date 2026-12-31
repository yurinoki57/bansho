import type {
  AccountLogout,
  LogoutConfirmation,
  AccountLogoutState,
} from "../../ports/inbound/account-logout";
import type { AccountLogoutStore } from "../../ports/outbound/account-logout-store";
import type { AccountLogoutService } from "../../services/account-logout-service";
/** 終了結果の確認時に新たな失効を引き起こさない。 */
export class CheckAccountLogoutUseCase implements AccountLogout {
  constructor(
    private readonly store: Pick<AccountLogoutStore, "status">,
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
      return (await this.store.status(key)) ? "ended" : "unknown";
    } catch {
      return "unavailable";
    }
  }
}
