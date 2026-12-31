import type {
  CheckGeneralLogout,
  CheckGeneralLogoutResult,
} from "../../ports/inbound/check-general-logout";
import type { GeneralLogoutService } from "../../services/general-logout-service";
/** 対象セッションが消えた後でも、独立した操作証明から保存済みの終了結果だけを確認する。 */
export class CheckGeneralLogoutUseCase implements CheckGeneralLogout {
  constructor(private readonly service: GeneralLogoutService) {}
  async execute(
    i: Parameters<CheckGeneralLogout["execute"]>[0],
  ): Promise<CheckGeneralLogoutResult> {
    const s = this.service,
      c = await s.configuration(i.requestOrigin);
    if (c.kind !== "ready") {
      return { kind: "unavailable" };
    }
    const found = await s.operation(i.operationId);
    if (found.kind !== "ready") {
      return found;
    }
    if (!s.destinationAllowed(found.model.state, c.registry)) {
      return { kind: "invalid-request" };
    }
    const browserHash = s.tokens.hash(i.browserProof),
      csrfHash = s.tokens.hash(i.csrfToken);
    if (
      !browserHash ||
      !csrfHash ||
      !s.matchesState(found.model.state.stateHash, i.state)
    ) {
      return { kind: "invalid-request" };
    }
    const status = found.model.status(
      {
        browserHash,
        csrfHash,
        currentHash: undefined,
        now: found.now,
        targetExists: found.targetExists,
      },
      false,
    );
    if (status !== "prepared" && status !== "ended") {
      return { kind: status === "target-changed" ? "invalid-request" : status };
    }
    if (status === "ended" && found.targetExists) {
      return { kind: "unavailable" };
    }
    return {
      kind: "observed",
      status,
      next: status === "ended" ? s.next(found.model.state, i.state) : null,
    };
  }
}
