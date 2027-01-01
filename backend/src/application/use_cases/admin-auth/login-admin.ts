import {
  LoginId,
  InputPassword,
  AdminAccountId,
  AdminAccount,
  StoredCredential,
} from "../../../domain/credentials";
import {
  AdminLoginRequest,
  LoginAttemptLimit,
} from "../../../domain/auth-state";
import { prepareLogin, decideLogin } from "../../../domain/admin-login-policy";
import type {
  LoginAdmin,
  LoginAdminInput,
  LoginAdminResult,
} from "../../ports/inbound/login-admin";
import type { LoginUnitOfWork } from "../../ports/outbound/login-unit-of-work";
import type { PasswordVerifier } from "../../ports/outbound/password-verifier";
import type { AuthTokens } from "../../ports/outbound/auth-tokens";

/**
 * 管理ユーザーがID・パスワードで管理機能へ入るための本人確認を取りまとめる。
 * 認証前要求と試行制限を確認し、資格情報の取得・パスワード照合・保存時の再検証を手配する。
 * パスワード一致だけでは成功とせず、要求消費とセッション保存を原子的に確定した場合だけ生トークンを返す。
 */
export class LoginAdminUseCase implements LoginAdmin {
  constructor(
    private readonly unitOfWork: LoginUnitOfWork,
    private readonly verifier: PasswordVerifier,
    private readonly tokens: AuthTokens,
  ) {}
  async execute(input: LoginAdminInput): Promise<LoginAdminResult> {
    const loginId = LoginId.create(input.userId);
    const password = InputPassword.create(input.password);
    if (loginId === undefined || password === undefined) {
      return { kind: "invalid-input" };
    }
    const requestHash = this.tokens.hash(input.requestId);
    const browserHash = this.tokens.hash(input.browserToken);
    const csrfHash = this.tokens.hash(input.csrfToken);
    if (!requestHash || !browserHash || !csrfHash) {
      return { kind: "invalid-request" };
    }
    const proof = {
      requestHash,
      browserHash,
      csrfHash,
      userIdNormalised: loginId.value,
    };
    const snapshot = await this.unitOfWork.inspect(proof);
    if (snapshot.kind === "unavailable") {
      return { kind: "unavailable" };
    }
    const request =
      snapshot.request === undefined
        ? undefined
        : AdminLoginRequest.restore(snapshot.request);
    const limit = LoginAttemptLimit.restore(
      snapshot.failedAt,
      snapshot.blockedUntil,
    );
    if (!limit || (snapshot.request !== undefined && request === undefined)) {
      return { kind: "unavailable" };
    }
    const context = { proof, request, limit, now: snapshot.now };
    const readiness = prepareLogin(context);
    if (readiness.kind !== "ready") {
      return readiness;
    }
    const id =
      snapshot.credential === undefined
        ? undefined
        : AdminAccountId.restore(snapshot.credential.internalId);
    if (snapshot.credential !== undefined && !id) {
      return { kind: "unavailable" };
    }
    const account =
      id && snapshot.credential
        ? new AdminAccount(
            id,
            loginId,
            StoredCredential.restore(snapshot.credential.record),
          )
        : undefined;
    const checked = await this.verifier.verify(
      password.reveal(),
      account?.credential.reveal(),
    );
    if (checked.kind === "unavailable") {
      return { kind: "unavailable" };
    }
    // 両引数は照合に使った同じ取得時点のアカウントであり、ここでは候補だけを判断する。
    // 取得後の変更はconfirmが照合時の資格情報と最新DB状態を比較して検出する。
    const candidate = decideLogin(context, account, account, checked.matched);
    if (
      candidate.kind === "unavailable" ||
      candidate.kind === "invalid-request"
    ) {
      return candidate;
    }
    const session = this.tokens.create();
    // 不一致も失敗計数の保存が必要なため、候補だけで応答せず原子的な確定へ進む。
    const result = await this.unitOfWork.confirm({
      proof,
      credential:
        account === undefined
          ? undefined
          : {
              internalId: account.id.value,
              record: account.credential.reveal(),
            },
      matched: candidate.kind === "success",
      operationId: this.tokens.operationId(),
      sessionHash: session.hash,
    });
    switch (result.kind) {
      case "confirmed":
        return { kind: "authenticated", sessionToken: session.value };
      case "invalid-request":
        return { kind: "invalid-request" };
      case "invalid-credentials":
        return { kind: "invalid-credentials" };
      case "limited":
        return { kind: "limited", retryAfter: result.retryAfter };
      case "unavailable":
        return { kind: "unavailable" };
    }
  }
}
