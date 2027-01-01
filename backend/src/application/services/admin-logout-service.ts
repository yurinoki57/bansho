import { AdminLogout } from "../../domain/admin-logout";
import type { AdminLogoutUnitOfWork } from "../ports/outbound/admin-logout-unit-of-work";
import type { AuthTokens } from "../ports/outbound/auth-tokens";
/** 管理ログアウトの操作復元と専用証明の照合を共有する。操作順序・確定範囲は各UseCaseが持ち、一般認証や他のUseCaseを呼ばない。 */
export class AdminLogoutService {
  constructor(
    readonly storage: AdminLogoutUnitOfWork,
    readonly tokens: AuthTokens,
  ) {}
  async operation(id: string): Promise<
    | {
        readonly kind: "ready";
        readonly model: AdminLogout;
        readonly now: number;
        readonly targetExists: boolean;
      }
    | { readonly kind: "invalid-request" | "unavailable" }
  > {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u.test(id)) {
      return { kind: "invalid-request" };
    }
    const found = await this.storage.find(id);
    if (found.kind !== "observed") {
      return {
        kind: found.kind === "unavailable" ? "unavailable" : "invalid-request",
      };
    }
    const model = AdminLogout.restore(found.operation);
    return model && model.state.id === id
      ? {
          kind: "ready",
          model,
          now: found.now,
          targetExists: found.targetExists,
        }
      : { kind: "unavailable" };
  }
}
