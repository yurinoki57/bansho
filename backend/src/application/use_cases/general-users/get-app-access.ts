import type {
  GetAppAccess,
  AccessResult,
} from "../../ports/inbound/app-access";
import type { AppAccessQueries } from "../../ports/outbound/app-access";
import type { AppCatalogService } from "../../services/app-catalog-service";
import type { AdminSessionService } from "../../services/admin-session-service";
import { GeneralUserId } from "../../../domain/general-user";
/** 管理者による対象確認のため、許可済みの組を現在の登録アプリに対応付ける。 */
export class GetAppAccessUseCase implements GetAppAccess {
  constructor(
    private readonly sessions: AdminSessionService,
    private readonly catalog: AppCatalogService,
    private readonly queries: AppAccessQueries,
  ) {}
  async execute(
    input: Parameters<GetAppAccess["execute"]>[0],
  ): Promise<AccessResult> {
    const auth = await this.sessions.check({ token: input.sessionToken });
    if (auth.kind !== "authenticated") {
      return { kind: auth.kind };
    }
    if (!GeneralUserId.restore(input.id)) {
      return { kind: "invalid-input" };
    }
    const registry = await this.catalog.read();
    if (!registry) {
      return { kind: "unavailable" };
    }
    const result = await this.queries.find(input.id);
    if (result.kind !== "found") {
      return { kind: result.kind };
    }
    const { id, userId, displayName, version, suspended, allowed } =
      result.value;
    return {
      kind: "ok",
      user: { id, userId, displayName, version },
      suspended,
      registryVersion: registry.version,
      apps: registry.apps.map((app) => ({
        ...app,
        allowed: allowed.includes(app.clientId),
      })),
    };
  }
}
