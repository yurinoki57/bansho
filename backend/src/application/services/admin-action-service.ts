import { AdminSession } from "../../domain/auth-state";
import { AdminActionToken } from "../../domain/admin-action-token";
import type { AdminActionRepository } from "../ports/outbound/admin-action-repository";
import type { AuthTokens } from "../ports/outbound/auth-tokens";
export type AdminActionCheckResult =
  | {
      readonly kind: "authorized";
      readonly sessionHash: string;
      readonly actionHash: string;
    }
  | {
      readonly kind:
        "not-authenticated" | "expired" | "invalid-request" | "unavailable";
    };

export interface AdminActionCheckInput {
  readonly sessionToken: string | undefined;
  readonly csrfToken: string | undefined;
}

/**
 * 一般ユーザーの追加・編集・削除で共通する、管理権限と更新用CSRFの事前確認を担う。
 * 保存状態を読み取り、Domainで管理セッションと更新要求の対応・期限を評価する。
 * 利用期限更新・トークン消費・最終確定は行わず、各UseCaseが依頼する保存時の再検証へ委ねる。
 */
export class AdminActionService {
  constructor(
    private readonly repository: AdminActionRepository,
    private readonly tokens: AuthTokens,
    private readonly scope: (hash: string) => string = (hash) => hash,
  ) {}
  async check(input: AdminActionCheckInput): Promise<AdminActionCheckResult> {
    const sessionHash =
      input.sessionToken === undefined
        ? undefined
        : this.tokens.hash(input.sessionToken);
    if (!sessionHash) {
      return { kind: "not-authenticated" };
    }
    const rawHash =
      input.csrfToken === undefined
        ? undefined
        : this.tokens.hash(input.csrfToken);
    const actionHash = rawHash && this.scope(rawHash);
    if (!actionHash) {
      return { kind: "invalid-request" };
    }
    const result = await this.repository.observe(sessionHash, actionHash);
    if (result.kind === "missing") {
      return { kind: "not-authenticated" };
    }
    if (result.kind === "unavailable") {
      return { kind: "unavailable" };
    }
    const status =
      AdminSession.restore(result.session)?.status(
        result.now,
        result.accountExists,
      ) ?? "unavailable";
    if (status === "expired") {
      return { kind: "expired" };
    }
    if (status === "missing") {
      return { kind: "not-authenticated" };
    }
    if (status !== "active" || result.session.tokenHash !== sessionHash) {
      return { kind: "unavailable" };
    }
    if (result.action === undefined) {
      return { kind: "invalid-request" };
    }
    const action = AdminActionToken.restore(result.action);
    if (!action) {
      return { kind: "unavailable" };
    }
    const actionStatus = action.status(sessionHash, result.now);
    if (actionStatus === "unavailable") {
      return { kind: "unavailable" };
    }
    if (actionStatus !== "valid" || action.state.tokenHash !== actionHash) {
      return { kind: "invalid-request" };
    }
    return { kind: "authorized", sessionHash, actionHash };
  }
}
