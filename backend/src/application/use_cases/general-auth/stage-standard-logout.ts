import type { StageStandardLogout } from "../../ports/inbound/stage-standard-logout";
import type { StandardLogoutRequests } from "../../ports/outbound/standard-logout-requests";
import type { GeneralLogoutService } from "../../services/general-logout-service";
/** 標準要求の短期保管を、有効な固定OP設定のもとで取りまとめる。ログインの終了は担当しない。 */
export class StageStandardLogoutUseCase implements StageStandardLogout {
  constructor(
    private readonly service: GeneralLogoutService,
    private readonly requests: StandardLogoutRequests,
  ) {}
  async execute(
    i: Parameters<StageStandardLogout["execute"]>[0],
  ): ReturnType<StageStandardLogout["execute"]> {
    const config = await this.service.configuration(i.requestOrigin);
    if (config.kind !== "ready") {
      return { kind: "unavailable" };
    }
    const selected = await this.service.select(config, {
      clientId: i.parameters["clientId"],
      redirectUri: i.parameters["redirectUri"],
      hint: i.parameters["hint"],
    });
    if (selected.kind !== "selected") {
      return {
        kind: selected.kind === "unavailable" ? "unavailable" : "invalid",
      };
    }
    const result = await this.requests.stage({
      ...i.parameters,
      registrationHash: selected.registrationHash ?? "op",
    });
    return result.kind === "staged"
      ? { kind: "staged", id: result.id, proof: result.proof }
      : { kind: "unavailable" };
  }
}
