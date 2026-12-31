import type { ConsumeStandardLogout } from "../../ports/inbound/consume-standard-logout";
import type { StandardLogoutRequests } from "../../ports/outbound/standard-logout-requests";
import type { GeneralLogoutService } from "../../services/general-logout-service";
/** 標準要求の一度限りの復元を、有効な固定OP設定のもとで取りまとめる。ログインの終了は担当しない。 */
export class ConsumeStandardLogoutUseCase implements ConsumeStandardLogout {
  constructor(
    private readonly service: GeneralLogoutService,
    private readonly requests: StandardLogoutRequests,
  ) {}
  async execute(
    i: Parameters<ConsumeStandardLogout["execute"]>[0],
  ): ReturnType<ConsumeStandardLogout["execute"]> {
    const config = await this.service.configuration(i.requestOrigin);
    if (config.kind !== "ready") {
      return { kind: "unavailable" };
    }
    const result = await this.requests.consume(i.id, i.proof);
    if (result.kind !== "consumed") {
      return { kind: result.kind };
    }
    const { registrationHash, ...parameters } = result.parameters;
    const selected = await this.service.select(config, {
      clientId: parameters["clientId"],
      redirectUri: parameters["redirectUri"],
      hint: parameters["hint"],
    });
    if (selected.kind === "unavailable") {
      return { kind: "unavailable" };
    }
    if (
      selected.kind !== "selected" ||
      registrationHash !== (selected.registrationHash ?? "op")
    ) {
      return { kind: "invalid" };
    }
    return { kind: "consumed", parameters };
  }
}
