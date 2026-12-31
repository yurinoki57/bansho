import type { OidcProviderService } from "./oidc-provider-service";
/** 管理画面の読取と保存を同じ公開項目の版に結び、設定の取得不能をアプリ未登録と混同しない。 */
export class AppCatalogService {
  constructor(
    private readonly provider: OidcProviderService,
    private readonly origin: string,
    private readonly digest: (text: string) => string,
  ) {}
  async read(): Promise<
    | {
        readonly version: string;
        readonly revision: number;
        readonly apps: readonly {
          readonly clientId: string;
          readonly displayName: string;
        }[];
      }
    | undefined
  > {
    const settings = await this.provider.readRegistry(this.origin);
    if (settings.kind !== "ready") {
      return undefined;
    }
    const apps = settings.registry.bindings
      .map(({ clientId }) => ({
        clientId,
        displayName: settings.registry.find(clientId)?.displayName ?? "",
      }))
      .sort((a, b) => (a.clientId < b.clientId ? -1 : 1));
    if (apps.some((a) => !a.displayName)) {
      return undefined;
    }
    const revision = settings.registry.revision;
    return {
      apps,
      revision,
      version: this.digest(JSON.stringify(revision ? [revision, apps] : apps)),
    };
  }
}
