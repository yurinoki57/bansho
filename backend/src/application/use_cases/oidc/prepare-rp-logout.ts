import type {
  PrepareRpLogout,
  PrepareRpLogoutResult,
} from "../../ports/inbound/prepare-rp-logout";
import type { GeneralLogoutService } from "../../services/general-logout-service";
/** 認証済みRPの内部Access Tokenを操作対象へ固定し、公開stateと非公開の操作証明を別々に準備する。 */
export class PrepareRpLogoutUseCase implements PrepareRpLogout {
  constructor(private readonly service: GeneralLogoutService) {}
  async execute(
    i: Parameters<PrepareRpLogout["execute"]>[0],
  ): Promise<PrepareRpLogoutResult> {
    const s = this.service,
      c = await s.client(i.requestOrigin, i.clientId, i.clientSecret);
    if (c.kind !== "ready") {
      return c;
    }
    const hash = s.tokens.hash(i.accessToken),
      uri = c.client.postLogoutRedirectUris[0];
    if (!hash || !uri) {
      return { kind: "invalid-request" };
    }
    const state = s.tokens.create(),
      proof = s.tokens.create(),
      id = s.tokens.operationId();
    const saved = await s.store.create({
      id,
      source: {
        kind: "access",
        hash,
        clientId: c.client.clientId,
        audience: c.client.resourceAudience,
      },
      rpProofHash: proof.hash,
      stateHash: s.crypto.digest(state.value),
      clientId: c.client.clientId,
      redirectUri: uri,
      registrationHash: c.registrationHash,
    });
    if (saved.kind === "missing") {
      return { kind: "invalid-request" };
    }
    if (saved.kind !== "observed") {
      return { kind: "unavailable" };
    }
    const url = new URL(c.issuer + "/oidc/logout");
    url.searchParams.set("client_id", c.client.clientId);
    url.searchParams.set("post_logout_redirect_uri", uri);
    url.searchParams.set("state", state.value);
    return {
      kind: "prepared",
      operationId: id,
      state: state.value,
      browserProof: proof.value,
      next: url.href,
      expiresAt: saved.operation.expiresAt,
    };
  }
}
