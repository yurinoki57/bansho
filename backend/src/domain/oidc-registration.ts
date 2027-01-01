/**
 * OIDCの認証結果がどの発行元から来たかを識別する、番所の正準HTTPS Origin。
 * 要求Hostから発行元を作らず登録設定を使うために、形式と要求Originとの一致を検証する。
 */
export class OidcIssuer {
  private constructor(readonly value: string) {}
  static create(value: string): OidcIssuer | undefined {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && url.origin === value
        ? new OidcIssuer(value)
        : undefined;
    } catch {
      return undefined;
    }
  }
  matches(requestOrigin: string): boolean {
    return requestOrigin === this.value;
  }
}

/**
 * 番所へログインを依頼する一つの第1者クライアントと、利用する保護対象の事前登録。
 * 認証先・コードの戻り先・トークンの用途を固定し、任意の外部サイトへの受渡しを防ぐ。
 * callbackは登録Originの登録経路に限り、クライアント認証にはIDと秘密情報の照合結果の両方を要求する。
 */
export class OidcClientRegistration {
  private constructor(
    readonly clientId: string,
    readonly clientSecretHash: string,
    readonly displayName: string,
    readonly redirectUris: readonly string[],
    readonly redirectUri: string,
    readonly resourceOrigin: string,
    readonly resourceAudience: string,
    readonly postLogoutRedirectUris: readonly string[],
    readonly browserContinuation: boolean,
    readonly sessionPolicy:
      | Readonly<{ idleSeconds: number; absoluteSeconds?: number | undefined }>
      | undefined,
    readonly defaultMaxAge: number | undefined,
  ) {}
  acceptsAuthentication(clientId: string, secretVerified: boolean): boolean {
    return secretVerified && clientId === this.clientId;
  }
  static create(
    issuer: OidcIssuer,
    value: {
      readonly clientId: string;
      readonly clientSecretHash: string;
      readonly displayName: string;
      readonly redirectUri?: string | undefined;
      readonly redirectUris?: readonly string[] | undefined;
      readonly resourceOrigin: string;
      readonly resourceAudience: string;
      readonly browserContinuation?: boolean | undefined;
      readonly sessionPolicy?:
        | { idleSeconds: number; absoluteSeconds?: number | undefined }
        | undefined;
      readonly defaultMaxAge?: number | undefined;
      readonly postLogoutRedirectUris?: readonly string[] | undefined;
    },
  ): OidcClientRegistration | undefined {
    const uris =
      value.redirectUri === undefined
        ? (value.redirectUris ?? [])
        : value.redirectUris === undefined
          ? [value.redirectUri]
          : [];
    const first = uris[0];
    const valid = (list: readonly string[]): boolean =>
      list.length > 0 &&
      new Set(list).size === list.length &&
      list.every((uri) => {
        try {
          const u = new URL(uri);
          return (
            u.origin === value.resourceOrigin &&
            u.protocol === "https:" &&
            uri === u.origin + u.pathname &&
            !/%(?:[2-7][a-fA-F0-9])/u.test(u.pathname)
          );
        } catch {
          return false;
        }
      });
    const identifier = /^[A-Za-z0-9_-]{1,64}$/u;
    const resource = OidcIssuer.create(value.resourceOrigin);
    if (
      !identifier.test(value.clientId) ||
      !identifier.test(value.resourceAudience) ||
      !/^[0-9a-f]{64}$/u.test(value.clientSecretHash) ||
      Array.from(value.displayName).length < 1 ||
      Array.from(value.displayName).length > 100 ||
      /[\p{Cc}\p{Cs}]/u.test(value.displayName) ||
      !resource ||
      !first ||
      !valid(uris) ||
      (value.postLogoutRedirectUris !== undefined &&
        !valid(value.postLogoutRedirectUris))
    ) {
      return undefined;
    }
    const loopback = (host: string): boolean =>
      ["localhost", "127.0.0.1", "[::1]"].includes(host);
    if (
      new URL(value.resourceOrigin).port !== "" &&
      !(
        loopback(new URL(issuer.value).hostname) &&
        loopback(new URL(value.resourceOrigin).hostname)
      )
    ) {
      return undefined;
    }
    return new OidcClientRegistration(
      value.clientId,
      value.clientSecretHash,
      value.displayName,
      Object.freeze([...uris]),
      first,
      value.resourceOrigin,
      value.resourceAudience,
      Object.freeze([...(value.postLogoutRedirectUris ?? [])]),
      value.browserContinuation === true,
      value.sessionPolicy,
      value.defaultMaxAge,
    );
  }
}

/** 全登録を一括検証し、未知のIDを別のRPへ読み替えない。 */
export class OidcClientRegistry {
  private constructor(
    private readonly clients: readonly OidcClientRegistration[],
    readonly bindings: readonly {
      readonly clientId: string;
      readonly browserContinuation?: boolean;
      readonly registrationHash: string;
      readonly audience: string;
      readonly redirectUri: string;
    }[],
    readonly revision = 0,
  ) {}
  static create(
    issuer: OidcIssuer,
    clients: readonly OidcClientRegistration[],
    logoutEnabled: boolean,
    digest: (value: string) => string,
    managed?: { revision: number; versions: ReadonlyMap<string, number> },
  ): OidcClientRegistry | undefined {
    if ((!managed && !clients.length) || clients.length > 8) {
      return undefined;
    }
    const ids = new Set<string>(),
      names = new Set<string>(),
      hashes = new Set<string>();
    for (const c of clients) {
      if (
        ids.has(c.clientId) ||
        ids.has(c.resourceAudience) ||
        c.resourceOrigin === issuer.value ||
        names.has(c.displayName) ||
        hashes.has(c.clientSecretHash) ||
        (logoutEnabled && c.postLogoutRedirectUris.length === 0)
      ) {
        return undefined;
      }
      ids.add(c.clientId);
      ids.add(c.resourceAudience);

      names.add(c.displayName);
      hashes.add(c.clientSecretHash);
    }
    const bindings = clients.map((c) =>
      Object.freeze({
        clientId: c.clientId,
        audience: c.resourceAudience,
        redirectUri: c.redirectUri,
        redirectUris: c.redirectUris,
        sessionPolicy: c.sessionPolicy,
        ...(c.browserContinuation ? { browserContinuation: true } : {}),
        registrationHash: digest(
          JSON.stringify([
            ...(managed?.versions.get(c.clientId)
              ? ["revision", managed.versions.get(c.clientId)]
              : []),
            issuer.value,
            c.clientId,
            c.clientSecretHash,
            c.resourceOrigin,
            c.redirectUri,
            c.resourceAudience,
            c.postLogoutRedirectUris[0] ?? null,
            ...(c.browserContinuation ? [true] : []),
            ...(c.sessionPolicy || c.defaultMaxAge !== undefined
              ? [
                  "policy",
                  c.sessionPolicy?.idleSeconds ?? null,
                  c.sessionPolicy?.absoluteSeconds ?? null,
                  c.defaultMaxAge ?? null,
                ]
              : []),
            ...(c.redirectUris.length > 1 || c.postLogoutRedirectUris.length > 1
              ? [c.redirectUris.slice(1), c.postLogoutRedirectUris.slice(1)]
              : []),
          ]),
        ),
      }),
    );
    return new OidcClientRegistry(
      Object.freeze([...clients]),
      Object.freeze(bindings),
      managed?.revision,
    );
  }
  find(id: string): OidcClientRegistration | undefined {
    return this.clients.find((c) => c.clientId === id);
  }
  matches(
    id: string,
    hash: string,
    audience: string,
  ): OidcClientRegistration | undefined {
    return this.bindings.some(
      (b) =>
        b.clientId === id &&
        b.registrationHash === hash &&
        b.audience === audience,
    )
      ? this.find(id)
      : undefined;
  }
  supportsLogout(): boolean {
    return this.clients.every((c) => c.postLogoutRedirectUris.length > 0);
  }
  single(): OidcClientRegistration | undefined {
    return this.clients.length === 1 ? this.clients[0] : undefined;
  }
}
