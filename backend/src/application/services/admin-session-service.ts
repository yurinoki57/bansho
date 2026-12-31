import { authorizeAdminSession } from "../../domain/admin-access-policy";
import type { AdminSessionRepository } from "../ports/outbound/admin-session-repository";
import type { AuthTokens } from "../ports/outbound/auth-tokens";

export interface AdminSessionCheckInput {
  readonly token: string | undefined;
}
export type AdminSessionCheckResult =
  | { readonly kind: "authenticated" }
  | { readonly kind: "not-authenticated" }
  | { readonly kind: "expired" }
  | { readonly kind: "unavailable" };

/**
 * 管理ログイン画面・管理状態確認・一般ユーザー参照に共通する、現在の管理ログインの検証手順。
 * 保存側へ検証と最終利用時刻の更新を依頼し、Domainの有効性判断と更新成立が揃った場合だけ認証済みを返す。
 * 更新操作の読取り専用の事前確認とは分け、未認証・期限切れ・確認不能を呼出側で区別できるようにする。
 */
export class AdminSessionService {
  constructor(
    private readonly repository: AdminSessionRepository,
    private readonly tokens: AuthTokens,
  ) {}
  async check(input: AdminSessionCheckInput): Promise<AdminSessionCheckResult> {
    const hash =
      input.token === undefined ? undefined : this.tokens.hash(input.token);
    if (!hash) {
      return { kind: "not-authenticated" };
    }
    const result = await this.repository.verifyAndTouch(hash);
    const status =
      result.kind === "observed"
        ? authorizeAdminSession(
            result.session,
            result.now,
            result.accountExists,
            result.applied,
          )
        : result.kind;
    switch (status) {
      case "active":
        return { kind: "authenticated" };
      case "missing":
        return { kind: "not-authenticated" };
      case "expired":
        return { kind: "expired" };
      case "unavailable":
        return { kind: "unavailable" };
    }
  }
}
