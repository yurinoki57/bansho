import {
  GeneralSessionId,
  authorizeGeneralSession,
} from "../../domain/general-session";
import { TokenHash } from "../../domain/auth-state";
import type { GeneralUserId } from "../../domain/general-user";
import type { GeneralSessionRepository } from "../ports/outbound/general-session-repository";
import type { AuthTokens } from "../ports/outbound/auth-tokens";
export type PrepareGeneralSessionResult =
  | {
      readonly kind: "prepared";
      readonly token: string;
      readonly id: GeneralSessionId;
      readonly user: GeneralUserId;
      readonly hash: TokenHash;
    }
  | { readonly kind: "unavailable" };
export type CheckGeneralSessionResult =
  | {
      readonly kind: "authenticated";
      readonly sessionId: string;
      readonly generalUserId: string;
      readonly createdAt: number;
      readonly absoluteExpiresAt: number;
    }
  | { readonly kind: "not-authenticated" | "expired" | "unavailable" };
/**
 * 一般ユーザーのログインを支える、セッション発行候補の準備と現在状態の確認を担う。
 * 準備では不変IDとトークンの対応を検証し、確認では保存側の利用更新とDomainの有効性判断を照合する。
 * 発行候補は認証済み状態ではなく、発行確定はログイン操作の原子的保存へ委ねる。
 */
export class GeneralSessionService {
  constructor(
    private readonly repository: GeneralSessionRepository,
    private readonly tokens: AuthTokens,
  ) {}
  prepare(user: GeneralUserId): PrepareGeneralSessionResult {
    const token = this.tokens.create();
    const id = GeneralSessionId.restore(this.tokens.operationId());
    const hash = TokenHash.restore(token.hash);
    if (!id || !hash || this.tokens.hash(token.value) !== hash.value) {
      return { kind: "unavailable" };
    }
    return { kind: "prepared", token: token.value, id, user, hash };
  }
  async check(token: string | undefined): Promise<CheckGeneralSessionResult> {
    const hash = token === undefined ? undefined : this.tokens.hash(token);
    if (!hash) {
      return { kind: "not-authenticated" };
    }
    const result = await this.repository.verifyAndTouch(hash);
    if (result.kind !== "observed") {
      return {
        kind: result.kind === "missing" ? "not-authenticated" : "unavailable",
      };
    }
    if (result.session.tokenHash !== hash) {
      return { kind: "unavailable" };
    }
    const status = authorizeGeneralSession(
      result.session,
      result.now,
      result.userExists,
      result.applied,
    );
    switch (status) {
      case "active":
        return {
          kind: "authenticated",
          sessionId: result.session.id,
          generalUserId: result.session.generalUserId,
          createdAt: result.session.createdAt,
          absoluteExpiresAt: result.session.absoluteExpiresAt,
        };
      case "missing":
        return { kind: "not-authenticated" };
      case "expired":
        return { kind: "expired" };
      case "unavailable":
        return { kind: "unavailable" };
    }
  }
}
