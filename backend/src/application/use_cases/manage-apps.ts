import type { ManageApps } from "../ports/inbound/manage-apps";
import type { AdminSessionService } from "../services/admin-session-service";
import type { AdminActionService } from "../services/admin-action-service";
import type { RegistryStore } from "../ports/outbound/app-registry";
import type { AuthTokens } from "../ports/outbound/auth-tokens";
import { catalog, type ClientInput } from "../../domain/app-registry";
import { OidcIssuer } from "../../domain/oidc-registration";
/** 管理者だけに登録を開示し、対象の観測版と全件の制約が成立する変更だけを確定する。 */
export class ManageAppsUseCase implements ManageApps {
  constructor(
    private readonly sessions: AdminSessionService,
    private readonly actions: AdminActionService,
    private readonly store: RegistryStore,
    private readonly tokens: AuthTokens,
    private readonly origin: string,
    private readonly logout: boolean,
    private readonly digest: (text: string) => string,
  ) {}
  async execute({
    sessionToken,
    csrfToken,
    change,
  }: Parameters<ManageApps["execute"]>[0]): ReturnType<ManageApps["execute"]> {
    if (!change) {
      const session = await this.sessions.check({ token: sessionToken });
      if (session.kind !== "authenticated") {
        return session;
      }
      const snapshot = await this.store.read();
      return snapshot
        ? {
            kind: "list",
            revision: snapshot.revision,
            entries: snapshot.entries,
          }
        : { kind: "registry-unavailable" };
    }
    const auth = await this.actions.check({ sessionToken, csrfToken });
    if (auth.kind !== "authorized") {
      return { kind: auth.kind };
    }
    const issuer = OidcIssuer.create(this.origin),
      current = await this.store.read();
    if (!issuer || !current) {
      return { kind: "registry-unavailable" };
    }
    const id =
      change.method === "POST" ? this.tokens.operationId() : change.clientId;
    const existing = current.entries.find((e) => e.client.clientId === id);
    if (change.method !== "POST" && !existing) {
      return { kind: "not-found" };
    }
    if (change.method === "POST" && (existing || current.entries.length >= 8)) {
      return { kind: "conflict" };
    }
    if (change.expectedVersion !== (existing?.version ?? current.revision)) {
      return { kind: "conflict" };
    }
    const rows: { version: number; client: ClientInput }[] =
      current.entries.filter((e) => e !== existing);
    const secret = change.method === "POST" ? this.tokens.create() : undefined;
    if (change.method !== "DELETE") {
      const { redirectUris, postLogoutRedirectUris } = change;
      const displayName = change.displayName.trim();
      if (
        /[\p{Cc}\p{Cs}]/u.test(change.displayName) ||
        !postLogoutRedirectUris.length ||
        !redirectUris.length ||
        [...redirectUris, ...postLogoutRedirectUris].some((u) =>
          u.includes("*"),
        )
      ) {
        return { kind: "invalid-input" };
      }
      if (rows.some((e) => e.client.displayName === displayName)) {
        return { kind: "conflict" };
      }
      const base: ClientInput = existing?.client ?? {
        displayName,
        resourceAudience: id,
        clientId: id,
        clientSecretHash: secret?.hash ?? "",
        resourceOrigin: change.method === "POST" ? change.resourceOrigin : "",
      };
      const client = {
        ...base,
        browserContinuation:
          change.browserContinuation === undefined
            ? base.browserContinuation
            : (change.browserContinuation ?? undefined),
        sessionPolicy:
          change.sessionPolicy === undefined
            ? base.sessionPolicy
            : (change.sessionPolicy ?? undefined),
        defaultMaxAge:
          change.defaultMaxAge === undefined
            ? base.defaultMaxAge
            : (change.defaultMaxAge ?? undefined),
        displayName,
        redirectUri: undefined,
        redirectUris,
        postLogoutRedirectUris,
      };
      if (
        existing &&
        existing.client.displayName === displayName &&
        client.browserContinuation === base.browserContinuation &&
        client.defaultMaxAge === base.defaultMaxAge &&
        client.sessionPolicy?.idleSeconds === base.sessionPolicy?.idleSeconds &&
        client.sessionPolicy?.absoluteSeconds ===
          base.sessionPolicy?.absoluteSeconds &&
        JSON.stringify(
          existing.client.redirectUris ?? [existing.client.redirectUri],
        ) === JSON.stringify(redirectUris) &&
        JSON.stringify(existing.client.postLogoutRedirectUris) ===
          JSON.stringify(postLogoutRedirectUris)
      ) {
        return { kind: "invalid-input" };
      }
      rows.splice(
        existing ? current.entries.indexOf(existing) : rows.length,
        0,
        { client, version: current.revision + 1 },
      );
    }
    const next = catalog(
      issuer,
      current.revision + 1,
      rows,
      this.logout,
      this.digest,
    );
    if (
      !next ||
      new TextEncoder().encode(
        JSON.stringify({ version: 2, clients: rows.map((r) => r.client) }),
      ).length > 16384
    ) {
      return { kind: "invalid-input" };
    }
    const saved = await this.store.save({
      catalog: next,
      attempt: this.tokens.operationId(),
      operationId: change.operationId,
      actionHash: auth.actionHash,
      sessionHash: auth.sessionHash,
      created: secret ? id : null,
      changed: id,
      removed: change.method === "DELETE" ? id : null,
    });
    if (saved !== "saved") {
      return { kind: saved };
    }
    if (change.method === "DELETE") {
      return { kind: "deleted" };
    }
    const entry = next.entries.find((e) => e.client.clientId === id);
    if (!entry) {
      return { kind: "unknown" };
    }
    return secret
      ? { kind: "created", entry, secret: secret.value }
      : { kind: "updated", entry };
  }
}
