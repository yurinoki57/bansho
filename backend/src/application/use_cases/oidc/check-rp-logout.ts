import type {
  CheckRpLogout,
  CheckRpLogoutResult,
} from "../../ports/inbound/check-rp-logout";
import type { GeneralLogoutService } from "../../services/general-logout-service";
/** client認証・操作証明と元のRP状態を照合し、OP終了とRP側の対象一致を区別して返す。 */
export class CheckRpLogoutUseCase implements CheckRpLogout {
  constructor(private readonly service: GeneralLogoutService) {}
  async execute(
    i: Parameters<CheckRpLogout["execute"]>[0],
  ): Promise<CheckRpLogoutResult> {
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
      proof = s.tokens.hash(i.browserProof),
      access =
        i.accessToken === undefined ? undefined : s.tokens.hash(i.accessToken);
    if (
      !proof ||
      op.rpProofHash !== proof ||
      op.clientId !== c.client.clientId ||
      op.registrationHash !== c.registrationHash ||
      op.redirectUri !== c.client.postLogoutRedirectUris[0] ||
      !s.matchesState(op.stateHash, i.state) ||
      (i.accessToken !== undefined && !access)
    ) {
      return { kind: "invalid-request" };
    }
    if (
      found.now < op.createdAt ||
      (op.endedAt !== null && found.now < op.endedAt) ||
      (op.completedAt !== null && found.now < op.completedAt) ||
      (op.cancelledAt !== null && found.now < op.cancelledAt)
    ) {
      return { kind: "unavailable" };
    }
    if (found.now >= op.retainUntil) {
      return { kind: "expired-request" };
    }
    if (op.endedAt !== null && found.targetExists) {
      return { kind: "unavailable" };
    }
    return {
      kind: "observed",
      status:
        op.cancelledAt !== null
          ? "cancelled"
          : op.completedAt !== null
            ? "complete"
            : op.endedAt !== null
              ? "ended"
              : "prepared",
      targetMatches: access === undefined || access === op.rpAccessHash,
      expiresAt: op.expiresAt,
    };
  }
}
