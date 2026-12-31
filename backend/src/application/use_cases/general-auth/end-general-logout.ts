import type {
  EndGeneralLogout,
  EndGeneralLogoutResult,
} from "../../ports/inbound/end-general-logout";
import type { GeneralLogoutService } from "../../services/general-logout-service";
/** 本人の操作証明と現在の対象を照合し、保存側での再検証・親削除・結果記録を一つに確定する。 */
export class EndGeneralLogoutUseCase implements EndGeneralLogout {
  constructor(private readonly service: GeneralLogoutService) {}
  async execute(
    i: Parameters<EndGeneralLogout["execute"]>[0],
  ): Promise<EndGeneralLogoutResult> {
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
      csrfHash = s.tokens.hash(i.csrfToken),
      currentHash =
        i.sessionToken === undefined
          ? undefined
          : s.tokens.hash(i.sessionToken);
    if (
      !browserHash ||
      !csrfHash ||
      (i.sessionToken !== undefined && !currentHash) ||
      !s.matchesState(found.model.state.stateHash, i.state)
    ) {
      return { kind: "invalid-request" };
    }
    const status = found.model.status(
      {
        browserHash,
        csrfHash,
        currentHash,
        now: found.now,
        targetExists: found.targetExists,
      },
      true,
    );
    if (status !== "prepared" && status !== "ended") {
      return { kind: status };
    }
    const result = await s.store.end({
      id: i.operationId,
      browserHash,
      csrfHash,
      currentHash,
      decisionId: s.tokens.operationId(),
    });
    if (result.kind !== "ended") {
      return { kind: result.kind };
    }
    return {
      kind: "ended",
      clearSessionCookie:
        currentHash !== undefined &&
        currentHash === found.model.state.targetHash,
      next: s.next(found.model.state, i.state),
    };
  }
}
