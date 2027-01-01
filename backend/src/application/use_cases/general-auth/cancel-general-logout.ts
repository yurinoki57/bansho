import type {
  CancelGeneralLogout,
  CancelGeneralLogoutResult,
} from "../../ports/inbound/cancel-general-logout";
import type { GeneralLogoutService } from "../../services/general-logout-service";
/** 未実行の確認操作だけを取り消し、一般ログインと他の終了操作を維持する。 */
export class CancelGeneralLogoutUseCase implements CancelGeneralLogout {
  constructor(private readonly service: GeneralLogoutService) {}
  async execute(
    i: Parameters<CancelGeneralLogout["execute"]>[0],
  ): Promise<CancelGeneralLogoutResult> {
    const s = this.service;
    const c = await s.configuration(i.requestOrigin);
    if (c.kind !== "ready") {
      return { kind: "unavailable" };
    }
    const browserHash = s.tokens.hash(i.browserProof),
      csrfHash = s.tokens.hash(i.csrfToken);
    if (!browserHash || !csrfHash) {
      return { kind: "invalid-request" };
    }
    const found = await s.operation(i.operationId);
    if (found.kind !== "ready") {
      return found;
    }
    if (!s.destinationAllowed(found.model.state, c.registry)) {
      return { kind: "invalid-request" };
    }
    return s.store.cancel({ id: i.operationId, browserHash, csrfHash });
  }
}
