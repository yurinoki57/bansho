import type {
  OidcClientRegistration,
  OidcClientRegistry,
} from "../../domain/oidc-registration";
import { GeneralLogout } from "../../domain/general-logout";
import type { AuthTokens } from "../ports/outbound/auth-tokens";
import type { LogoutCryptography } from "../ports/outbound/logout-cryptography";
import type { GeneralLogoutUnitOfWork } from "../ports/outbound/general-logout-unit-of-work";
import type {
  RegistryResult,
  OidcProviderService,
} from "./oidc-provider-service";
import type { OidcClientAuthenticationService } from "./oidc-client-authentication-service";
export type GeneralLogoutPreparation =
  | {
      readonly kind: "prepared";
      readonly operationId: string;
      readonly browserProof: string;
      readonly csrfToken: string;
      readonly expiresAt: number;
      readonly subject: string | null;
      readonly state: string | undefined;
      readonly alreadyEnded: boolean;
      readonly rpBound: boolean;
      readonly displayName: string;
      readonly resourceOrigin: string;
    }
  | {
      readonly kind:
        | "invalid-request"
        | "target-changed"
        | "expired-request"
        | "not-authenticated"
        | "unavailable";
    };
/**
 * 一般ログアウトの各UseCaseが共通して使う、固定OP設定・操作復元・証明照合を担う。
 * 操作ごとの準備・終了・照会の順序と確定範囲はUseCaseが持ち、このServiceから他のUseCaseを呼ばない。
 */
export class GeneralLogoutService {
  constructor(
    readonly store: GeneralLogoutUnitOfWork,
    readonly tokens: AuthTokens,
    readonly crypto: LogoutCryptography,
    private readonly provider: OidcProviderService,
    private readonly clients: OidcClientAuthenticationService,
    private readonly enabled: boolean,
  ) {}
  async select(
    c: Extract<RegistryResult, { kind: "ready" }>,
    p: {
      readonly clientId?: string | undefined;
      readonly hint?: string | undefined;
      readonly redirectUri?: string | undefined;
    },
  ): Promise<
    | {
        kind: "selected";
        client: OidcClientRegistration | undefined;
        registrationHash: string | null;
        hint:
          | Extract<
              Awaited<ReturnType<LogoutCryptography["verifyHint"]>>,
              { kind: "verified" }
            >
          | undefined;
      }
    | { kind: "invalid-request" | "unavailable" }
  > {
    const hint =
      p.hint === undefined
        ? undefined
        : await this.crypto.verifyHint({
            token: p.hint,
            issuer: c.issuer,
            clientId: p.clientId,
            keys: c.publicKeys,
          });
    if (hint && hint.kind !== "verified") {
      return {
        kind: hint.kind === "unavailable" ? "unavailable" : "invalid-request",
      };
    }
    const id = hint?.clientId ?? p.clientId;
    if (id === undefined && p.redirectUri === undefined) {
      return {
        kind: "selected",
        client: undefined,
        registrationHash: null,
        hint,
      };
    }
    const client = id === undefined ? undefined : c.registry.find(id);
    const binding = c.registry.bindings.find((b) => b.clientId === id);
    if (
      !client ||
      !binding ||
      (p.redirectUri !== undefined &&
        !client.postLogoutRedirectUris.includes(p.redirectUri))
    ) {
      return { kind: "invalid-request" };
    }
    return {
      kind: "selected",
      client,
      registrationHash: binding.registrationHash,
      hint,
    };
  }
  async prepare(i: {
    readonly requestOrigin: string;
    readonly sessionToken: string | undefined;
    readonly parameters: {
      readonly clientId: string | undefined;
      readonly redirectUri: string | undefined;
      readonly state: string | undefined;
      readonly hint: string | undefined;
    };
    readonly browserProofs: Readonly<Record<string, string>>;
  }): Promise<GeneralLogoutPreparation> {
    const c = await this.configuration(i.requestOrigin);
    if (c.kind !== "ready") {
      return c;
    }
    const p = i.parameters;
    const selected = await this.select(c, p);
    if (selected.kind !== "selected") {
      return selected;
    }
    const { client, registrationHash, hint } = selected;
    if (
      p.state !== undefined &&
      (new TextEncoder().encode(p.state).length < 1 ||
        new TextEncoder().encode(p.state).length > 512 ||
        /[\p{Cc}\p{Cs}]/u.test(p.state))
    ) {
      return { kind: "invalid-request" };
    }
    const current =
      i.sessionToken === undefined
        ? undefined
        : this.tokens.hash(i.sessionToken);
    if (i.sessionToken !== undefined && current === undefined) {
      return { kind: "invalid-request" };
    }
    const stateHash =
      p.state === undefined ? null : this.crypto.digest(p.state);
    let found =
      stateHash === null
        ? ({ kind: "missing" } as const)
        : await this.store.findState(stateHash);
    if (found.kind === "unavailable") {
      return found;
    }
    if (found.kind !== "observed") {
      if (current === undefined) {
        return { kind: "not-authenticated" };
      }
      found = await this.store.create({
        id: this.tokens.operationId(),
        source: { kind: "session", hash: current },
        rpProofHash: null,
        stateHash,
        clientId: client?.clientId ?? null,
        registrationHash,
        redirectUri: p.redirectUri ?? null,
      });
    }
    if (found.kind !== "observed") {
      return found.kind === "unavailable"
        ? found
        : { kind: "not-authenticated" };
    }
    const op = found.operation;
    if (
      (op.targetHash !== (current ?? null) &&
        !(current === undefined && !found.targetExists)) ||
      op.redirectUri !== (p.redirectUri ?? null) ||
      op.clientId !== (client?.clientId ?? null) ||
      op.registrationHash !== registrationHash
    ) {
      return { kind: "target-changed" };
    }
    if (hint) {
      if (
        hint.issuedAt > found.now ||
        found.now - hint.issuedAt >= 86400000 ||
        hint.subject !== op.subject ||
        (hint.sessionId !== undefined && hint.sessionId !== op.sessionId)
      ) {
        return { kind: "target-changed" };
      }
    }
    const existing = i.browserProofs[op.id],
      browser =
        existing === undefined
          ? this.tokens.create()
          : { value: existing, hash: this.tokens.hash(existing) },
      csrf = this.tokens.create();
    if (
      browser.hash === undefined ||
      (op.browserHash !== null && op.browserHash !== browser.hash)
    ) {
      return { kind: "invalid-request" };
    }
    const bound = await this.store.bindBrowser({
      id: op.id,
      targetHash:
        current ??
        (found.targetExists ? undefined : (op.targetHash ?? undefined)),
      browserHash: browser.hash,
      csrfHash: csrf.hash,
    });
    if (bound.kind !== "observed") {
      return bound.kind === "missing" ? { kind: "invalid-request" } : bound;
    }
    if (
      bound.operation.browserHash !== browser.hash ||
      bound.operation.csrfHash !== csrf.hash
    ) {
      return { kind: "invalid-request" };
    }
    return {
      kind: "prepared",
      operationId: op.id,
      browserProof: browser.value,
      csrfToken: csrf.value,
      expiresAt: op.expiresAt,
      subject: op.subject,
      state: p.state,
      alreadyEnded: op.endedAt !== null,
      rpBound: op.rpProofHash !== null,
      displayName: client?.displayName ?? "番所",
      resourceOrigin: client?.resourceOrigin ?? c.issuer,
    };
  }
  async configuration(origin: string): Promise<RegistryResult> {
    if (!this.enabled) {
      return { kind: "unavailable" } as const;
    }
    const c = await this.provider.readRegistry(origin);
    return c.kind === "ready" && c.registry.supportsLogout()
      ? c
      : ({ kind: "unavailable" } as const);
  }
  async client(
    origin: string,
    id: string,
    secret: string,
  ): Promise<
    | {
        kind: "ready";
        client: OidcClientRegistration;
        issuer: string;
        registrationHash: string;
      }
    | { readonly kind: "invalid-client" | "unavailable" }
  > {
    const c = await this.configuration(origin);
    if (c.kind !== "ready") {
      return { kind: "unavailable" } as const;
    }
    const client = c.registry.find(id),
      binding = c.registry.bindings.find((b) => b.clientId === id);
    return client &&
      binding &&
      this.clients.authenticate(client, { clientId: id, secret })
      ? {
          kind: "ready",
          client,
          issuer: c.issuer,
          registrationHash: binding.registrationHash,
        }
      : ({ kind: "invalid-client" } as const);
  }
  async operation(id: string): Promise<
    | {
        readonly kind: "ready";
        readonly model: GeneralLogout;
        readonly now: number;
        readonly targetExists: boolean;
      }
    | { readonly kind: "invalid-request" | "unavailable" }
  > {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u.test(id)) {
      return { kind: "invalid-request" } as const;
    }
    const r = await this.store.find(id);
    if (r.kind === "unavailable") {
      return r;
    }
    if (r.kind !== "observed") {
      return { kind: "invalid-request" } as const;
    }
    const model = GeneralLogout.restore(r.operation);
    return model && model.state.id === id
      ? ({
          kind: "ready",
          model,
          now: r.now,
          targetExists: r.targetExists,
        } as const)
      : ({ kind: "unavailable" } as const);
  }
  matchesState(expected: string | null, value: string | undefined): boolean {
    return expected === null
      ? value === undefined
      : value !== undefined && this.crypto.digest(value) === expected;
  }
  destinationAllowed(
    s: {
      readonly clientId: string | null;
      readonly registrationHash: string | null;
      readonly redirectUri: string | null;
    },
    registry: OidcClientRegistry,
  ): boolean {
    if (s.clientId === null) {
      return s.registrationHash === null && s.redirectUri === null;
    }
    const client = registry.find(s.clientId);
    return (
      !!client &&
      registry.bindings.some(
        (b) =>
          b.clientId === s.clientId &&
          b.registrationHash === s.registrationHash,
      ) &&
      (s.redirectUri === null ||
        client.postLogoutRedirectUris.includes(s.redirectUri))
    );
  }
  next(
    s: { readonly redirectUri: string | null },
    state: string | undefined,
  ): string | null {
    return s.redirectUri === null
      ? null
      : s.redirectUri +
          (state === undefined ? "" : "?state=" + encodeURIComponent(state));
  }
}
