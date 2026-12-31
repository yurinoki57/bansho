import {
  LoginId,
  InputPassword,
  StoredCredential,
} from "../../../domain/credentials";
import { GeneralUserId } from "../../../domain/general-user";
import { GeneralSession } from "../../../domain/general-session";
import {
  GeneralLoginRequest,
  ACCOUNT_LOGIN_ID,
  GeneralLoginLimit,
  GeneralLoginCredential,
  prepareGeneralLogin,
  decideGeneralLogin,
} from "../../../domain/general-login";
import type {
  LoginGeneralUser,
  LoginGeneralUserInput,
  LoginGeneralUserResult,
} from "../../ports/inbound/login-general-user";
import type { GeneralLoginUnitOfWork } from "../../ports/outbound/general-login-unit-of-work";
import type { PasswordVerifier } from "../../ports/outbound/password-verifier";
import type { AuthTokens } from "../../ports/outbound/auth-tokens";
import type { GeneralSessionService } from "../../services/general-session-service";
/**
 * 保護対象から案内された一般ユーザーのID・パスワードを確認し、元の認可要求を続行できる状態にする。
 * 認証前要求と試行制限・資格情報を検証し、親セッションの発行候補と保存時の再検証を取りまとめる。
 * 要求消費・セッション保存の確定後だけCookie用の元値と続行先の要求IDを返し、認可コードはここでは発行しない。
 */
export class LoginGeneralUserUseCase implements LoginGeneralUser {
  constructor(
    private readonly unitOfWork: GeneralLoginUnitOfWork,
    private readonly verifier: PasswordVerifier,
    private readonly tokens: AuthTokens,
    private readonly sessions: Pick<GeneralSessionService, "prepare">,
  ) {}
  async execute(input: LoginGeneralUserInput): Promise<LoginGeneralUserResult> {
    const loginId = LoginId.create(input.userId),
      password = InputPassword.create(input.password);
    if (!loginId || !password) {
      return { kind: "invalid-input" };
    }
    const requestHash = this.tokens.hash(input.requestId),
      browserHash = this.tokens.hash(input.browserToken),
      csrfHash = this.tokens.hash(input.csrfToken);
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
    if (snapshot.kind !== "ready") {
      return { kind: "unavailable" };
    }
    const request =
      snapshot.request === undefined
        ? undefined
        : GeneralLoginRequest.restore({ ...snapshot.request });
    const limit = GeneralLoginLimit.restore(
      snapshot.failedAt,
      snapshot.blockedUntil,
    );
    if (!limit || (snapshot.request !== undefined && !request)) {
      return { kind: "unavailable" };
    }
    const context = { request, proof, limit, now: snapshot.now };
    const readiness = prepareGeneralLogin(context);
    if (readiness.kind !== "ready") {
      return readiness;
    }
    if (
      (request?.state.authorizationRequestId === ACCOUNT_LOGIN_ID) !==
      (input.purpose === "account")
    ) {
      return { kind: "invalid-request" };
    }
    const id =
      snapshot.credential === undefined
        ? undefined
        : GeneralUserId.restore(snapshot.credential.internalId);
    if (snapshot.credential !== undefined && !id) {
      return { kind: "unavailable" };
    }
    const account =
      id && snapshot.credential
        ? new GeneralLoginCredential(
            id,
            StoredCredential.restore(snapshot.credential.record),
          )
        : undefined;
    const checked = await this.verifier.verify(
      password.reveal(),
      account?.credential.reveal(),
    );
    if (checked.kind !== "verified") {
      return { kind: "unavailable" };
    }
    const candidate = decideGeneralLogin(
      context,
      account,
      account,
      checked.matched,
    );
    if (
      candidate.kind === "unavailable" ||
      candidate.kind === "invalid-request" ||
      candidate.kind === "expired-request"
    ) {
      return candidate;
    }
    const prepared =
      candidate.kind === "success" && account !== undefined
        ? this.sessions.prepare(account.user)
        : undefined;
    if (prepared?.kind === "unavailable") {
      return { kind: "unavailable" };
    }
    const result = await this.unitOfWork.confirm({
      previousSessionHash: input.previousSessionToken
        ? this.tokens.hash(input.previousSessionToken)
        : undefined,
      proof,
      credential:
        account === undefined || snapshot.credential === undefined
          ? undefined
          : {
              version: snapshot.credential.version,
              internalId: account.user.value,
              record: account.credential.reveal(),
            },
      matched: candidate.kind === "success",
      operationId: this.tokens.operationId(),
      session:
        prepared === undefined
          ? undefined
          : { id: prepared.id.value, tokenHash: prepared.hash.value },
    });
    switch (result.kind) {
      case "confirmed": {
        if (
          prepared === undefined ||
          candidate.kind !== "success" ||
          request === undefined ||
          result.authorizationRequestId !==
            request.state.authorizationRequestId ||
          result.session.id !== prepared.id.value ||
          result.session.generalUserId !== prepared.user.value
        ) {
          return { kind: "unavailable" };
        }
        const saved = GeneralSession.restore({
          ...result.session,
          tokenHash: prepared.hash.value,
        });
        if (!saved) {
          return { kind: "unavailable" };
        }
        return {
          kind: "authenticated",
          sessionToken: prepared.token,
          authorizationRequestId: request.state.authorizationRequestId,
        };
      }
      case "expired-request":
        return { kind: "expired-request" };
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
