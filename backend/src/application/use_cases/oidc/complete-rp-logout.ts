import type {
  CompleteRpLogout,
  CompleteRpLogoutResult,
} from "../../ports/inbound/complete-rp-logout";
import type { GeneralLogoutService } from "../../services/general-logout-service";
/** 信頼するRPがCookie終了を確認した申告に対し、元のOP終了を保存側で再検証して完了を記録する。 */
export class CompleteRpLogoutUseCase implements CompleteRpLogout {
  constructor(private readonly service: GeneralLogoutService) {}
  async execute(
    i: Parameters<CompleteRpLogout["execute"]>[0],
  ): Promise<CompleteRpLogoutResult> {
    const s = this.service,
      c = await s.client(i.requestOrigin, i.clientId, i.clientSecret);
    if (c.kind !== "ready") {
      return c;
    }
    const found = await s.operation(i.operationId);
    if (found.kind !== "ready") {
      return found;
    }
    const op = found.model.state,
      proof = s.tokens.hash(i.browserProof);
    if (
      !proof ||
      op.rpProofHash !== proof ||
      op.clientId !== c.client.clientId ||
      op.registrationHash !== c.registrationHash ||
      op.redirectUri !== c.client.postLogoutRedirectUris[0] ||
      !s.matchesState(op.stateHash, i.state) ||
      op.endedAt === null ||
      op.cancelledAt !== null
    ) {
      return { kind: "invalid-request" };
    }
    if (
      found.now < op.endedAt ||
      (op.completedAt !== null && found.now < op.completedAt) ||
      found.targetExists
    ) {
      return { kind: "unavailable" };
    }
    if (found.now >= op.retainUntil) {
      return { kind: "expired-request" };
    }
    const saved = await s.store.complete({
      id: i.operationId,
      rpProofHash: proof,
      clientId: c.client.clientId,
    });
    return saved.kind === "observed" &&
      saved.operation.completedAt !== null &&
      saved.now >= saved.operation.completedAt &&
      saved.now < saved.operation.retainUntil &&
      !saved.targetExists
      ? { kind: "complete" }
      : { kind: "unavailable" };
  }
}
