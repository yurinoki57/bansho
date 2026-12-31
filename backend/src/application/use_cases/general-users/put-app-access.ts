import type {
  PutAppAccess,
  AccessResult,
} from "../../ports/inbound/app-access";
import type { AppAccessUnitOfWork } from "../../ports/outbound/app-access";
import type { AppCatalogService } from "../../services/app-catalog-service";
import type { AdminActionService } from "../../services/admin-action-service";
import type { AuthTokens } from "../../ports/outbound/auth-tokens";
import { GeneralUserId, isUserVersion } from "../../../domain/general-user";
import { validGrants } from "../../../domain/app-access";
/** 変更確認後に管理権限とアプリの版を照合し、許可と停止の変更が確定した結果だけを返す。 */
export class PutAppAccessUseCase implements PutAppAccess {
  constructor(
    private readonly actions: AdminActionService,
    private readonly catalog: AppCatalogService,
    private readonly tokens: AuthTokens,
    private readonly unit: AppAccessUnitOfWork,
  ) {}
  async execute(
    input: Parameters<PutAppAccess["execute"]>[0],
  ): Promise<AccessResult> {
    const auth = await this.actions.check({
      sessionToken: input.sessionToken,
      csrfToken: input.csrfToken,
    });
    if (auth.kind !== "authorized") {
      return { kind: auth.kind };
    }
    const registry = await this.catalog.read();
    if (!registry) {
      return { kind: "unavailable" };
    }
    if (input.registryVersion !== registry.version) {
      return { kind: "version-conflict" };
    }
    if (
      !GeneralUserId.restore(input.id) ||
      !isUserVersion(input.expectedVersion) ||
      !validGrants(
        input.allowedClientIds,
        registry.apps.map((a) => a.clientId),
      )
    ) {
      return { kind: "invalid-input" };
    }
    const result = await this.unit.confirm({
      id: input.id,
      expectedVersion: input.expectedVersion,
      registryRevision: registry.revision,
      suspended: input.suspended,
      grants: input.allowedClientIds.map((clientId) => ({
        clientId,
        grantId: this.tokens.operationId(),
      })),
      operationId: this.tokens.operationId(),
      sessionHash: auth.sessionHash,
      actionHash: auth.actionHash,
    });
    if (result.kind !== "saved") {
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
