import {
  OidcClientRegistration,
  OidcClientRegistry,
  type OidcIssuer,
} from "./oidc-registration";
export type ClientInput = Parameters<typeof OidcClientRegistration.create>[1];
export interface Entry {
  readonly client: ClientInput;
  readonly version: number;
  readonly hash: string;
}
export interface Catalog {
  readonly revision: number;
  readonly entries: readonly Entry[];
  readonly registry: OidcClientRegistry;
}
/** 移行した登録は版0で従来の照合値を維持する。変更後は同じ設定に戻しても以前の連携を認めない。 */
export function catalog(
  issuer: OidcIssuer,
  revision: number,
  rows: readonly { client: ClientInput; version: number }[],
  logout: boolean,
  digest: (text: string) => string,
): Catalog | undefined {
  const clients: OidcClientRegistration[] = [];
  const versions = new Map<string, number>();
  for (const { client, version } of rows) {
    const item = OidcClientRegistration.create(issuer, client);
    if (
      !item ||
      !Number.isSafeInteger(version) ||
      version < 0 ||
      version > revision
    ) {
      return undefined;
    }
    clients.push(item);
    versions.set(client.clientId, version);
  }
  const registry = OidcClientRegistry.create(issuer, clients, logout, digest, {
    revision,
    versions,
  });
  if (!registry) {
    return undefined;
  }
  const entries: Entry[] = [];
  for (const row of rows) {
    const binding = registry.bindings.find(
      (b) => b.clientId === row.client.clientId,
    );
    if (!binding) {
      return undefined;
    }
    entries.push({ ...row, hash: binding.registrationHash });
  }
  return { entries, registry, revision };
}
