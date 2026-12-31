import { GeneralSession } from "../../../domain/general-session";
import {
  OidcAuthorizationCode,
  OidcAccessToken,
  inspectOidcCodeGrant,
  createOidcIdTokenClaims,
} from "../../../domain/oidc-token";
import type {
  ExchangeOidcCode,
  ExchangeOidcCodeResult,
} from "../../ports/inbound/exchange-oidc-code";
import type { OidcTokenUnitOfWork } from "../../ports/outbound/oidc-token-unit-of-work";
import type { AuthTokens } from "../../ports/outbound/auth-tokens";
import type {
  OidcTokenCryptography,
  OidcIdTokenSigner,
} from "../../ports/outbound/oidc-token-cryptography";
import type { OidcProviderService } from "../../services/oidc-provider-service";
import { OidcClientAuthenticationService } from "../../services/oidc-client-authentication-service";
/**
 * クライアントが認可コードを、認証結果を伝えるID Tokenと継続利用を確認するAccess Tokenへ交換する処理。
 * client認証・コードと戻り先・PKCEの証明を確認し、署名と保存時の最新状態の再検証を取りまとめる。
 * コード消費・トークン保存・親利用更新の原子的な確定後だけ元値を返し、正当な再送時の失効も保存側へ依頼する。
 */
export class ExchangeOidcCodeUseCase implements ExchangeOidcCode {
  constructor(
    private readonly provider: OidcProviderService,
    private readonly storage: OidcTokenUnitOfWork,
    private readonly tokens: AuthTokens,
    private readonly cryptography: OidcTokenCryptography,
    private readonly signer: OidcIdTokenSigner,
    private readonly clients: OidcClientAuthenticationService = new OidcClientAuthenticationService(
      cryptography,
    ),
  ) {}
  async execute(
    input: Parameters<ExchangeOidcCode["execute"]>[0],
  ): Promise<ExchangeOidcCodeResult> {
    const unavailable = {
      kind: "error",
      error: "temporarily_unavailable",
    } as const;
    const settings = await this.provider.readRegistry(input.requestOrigin);
    if (settings.kind !== "ready") {
      return unavailable;
    }
    const client = settings.registry.find(input.clientId);
    if (
      !client ||
      !this.clients.authenticate(client, {
        clientId: input.clientId,
        secret: input.clientSecret,
      })
    ) {
      return { kind: "error", error: "invalid_client" };
    }
    if (input.grantType !== "authorization_code") {
      return { kind: "error", error: "unsupported_grant_type" };
    }
    if (!input.code || !input.redirectUri || !input.verifier) {
      return { kind: "error", error: "invalid_request" };
    }
    const hash = this.tokens.hash(input.code);
    if (!hash || !/^[A-Za-z0-9._~-]{43,128}$/u.test(input.verifier)) {
      return { kind: "error", error: "invalid_grant" };
    }
    const challenge = this.cryptography.challenge(input.verifier),
      observed = await this.storage.inspect(hash);
    if (observed.kind !== "observed") {
      return unavailable;
    }
    const code =
        observed.code === undefined
          ? undefined
          : OidcAuthorizationCode.restore({ ...observed.code }),
      session =
        observed.session === undefined
          ? undefined
          : GeneralSession.restore({ ...observed.session });
    if (
      (observed.code !== undefined && !code) ||
      (observed.session !== undefined && !session) ||
      (code !== undefined && code.state.hash !== hash)
    ) {
      return unavailable;
    }
    const binding = settings.registry.bindings.find(
      (b) => b.clientId === client.clientId,
    );
    if (
      !binding ||
      observed.code?.registrationHash !== binding.registrationHash ||
      observed.code.audience !== client.resourceAudience
    ) {
      return { kind: "error", error: "invalid_grant" };
    }
    const proof = {
      clientId: client.clientId,
      redirectUri: input.redirectUri,
      challenge,
    };
    const status = inspectOidcCodeGrant(code, session, proof, observed.now);
    if (status === "unavailable") {
      return unavailable;
    }
    if (status === "invalid" || !code) {
      return { kind: "error", error: "invalid_grant" };
    }
    if (!client.redirectUris.includes(input.redirectUri)) {
      return { kind: "error", error: "invalid_grant" };
    }
    const claims =
      status === "ready" && session !== undefined
        ? createOidcIdTokenClaims(
            settings.issuer,
            client.clientId,
            code,
            session,
            observed.now,
          )
        : undefined;
    if (status === "ready" && !claims) {
      return unavailable;
    }
    const signed =
      claims === undefined
        ? undefined
        : await this.signer.sign({
            issuer: claims.iss,
            subject: claims.sub,
            clientId: claims.aud,
            issuedAt: claims.iat,
            expiresAt: claims.exp,
            authenticatedAt:
              observed.session?.authenticatedAt === undefined
                ? claims.auth_time
                : Math.floor(observed.session.authenticatedAt / 1000),
            nonce: claims.nonce,
            sessionId: claims.sid,
          });
    if (signed?.kind === "unavailable") {
      return unavailable;
    }
    const candidate = status === "ready" ? this.tokens.create() : undefined;
    const confirmed = await this.storage.confirm({
      operationId: this.tokens.operationId(),
      codeHash: hash,
      registrationHash: binding.registrationHash,
      clientId: client.clientId,
      redirectUri: input.redirectUri,
      challenge,
      audience: client.resourceAudience,
      observedAt: observed.now,
      expectedSessionId: session?.state.id,
      expectedSubject: session?.state.generalUserId,
      expectedCodeCreatedAt: code.state.createdAt,
      expectedCode: {
        nonce: code.state.nonce,
        scope: code.state.scope,
        expiresAt: code.state.expiresAt,
        authorizationRequestId: code.state.authorizationRequestId,
      },
      idTokenExpiresAt: claims?.exp,
      accessTokenHash: candidate?.hash,
    });
    if (confirmed.kind !== "exchanged") {
      return confirmed.kind === "unavailable"
        ? unavailable
        : { kind: "error", error: "invalid_grant" };
    }
    const parent = GeneralSession.restore({ ...confirmed.session }),
      access = OidcAccessToken.restore({ ...confirmed.access });
    if (
      status !== "ready" ||
      !candidate ||
      signed?.kind !== "signed" ||
      !claims ||
      !parent ||
      !access ||
      access.state.hash !== candidate.hash ||
      access.state.codeHash !== hash ||
      access.state.clientId !== client.clientId ||
      access.state.audience !== client.resourceAudience ||
      access.state.scope !== code.state.scope ||
      parent.state.id !== session?.state.id ||
      parent.state.generalUserId !== claims.sub ||
      parent.state.createdAt !== session.state.createdAt ||
      parent.state.absoluteExpiresAt !== session.state.absoluteExpiresAt ||
      parent.state.lastUsedAt !== confirmed.now ||
      access.state.createdAt !== confirmed.now ||
      access.status(parent, confirmed.now) !== "active" ||
      confirmed.expiresIn !==
        Math.floor((access.state.expiresAt - confirmed.now) / 1000) ||
      confirmed.expiresIn <= 0 ||
      confirmed.now < observed.now ||
      confirmed.now - observed.now > 5000 ||
      claims.exp * 1000 <= confirmed.now
    ) {
      return unavailable;
    }
    return {
      kind: "tokens",
      accessToken: candidate.value,
      idToken: signed.token,
      expiresIn: confirmed.expiresIn,
      scope: confirmed.access.scope,
    };
  }
}
