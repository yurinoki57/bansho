import { DisplayName, isUserVersion } from "../../../domain/general-user";
import type {
  ProfileChange,
  ProfileResult,
  UpdateProfile,
} from "../../ports/inbound/update-profile";
import type { ProfileRepository } from "../../ports/outbound/profile-repository";
import type { AuthTokens } from "../../ports/outbound/auth-tokens";
/** 保存時にもCookieから本人と有効期限を照合する。 */
export class UpdateProfileUseCase implements UpdateProfile {
  constructor(
    private readonly profiles: ProfileRepository,
    private readonly tokens: AuthTokens,
  ) {}
  async execute(input: ProfileChange): Promise<ProfileResult> {
    const hash = this.tokens.hash(input.sessionToken),
      name = DisplayName.create(input.displayName);
    if (!hash) {
      return { kind: "expired" };
    }
    if (!name || !isUserVersion(input.version)) {
      return { kind: "invalid" };
    }
    try {
      const kind = await this.profiles.save(hash, input.version, name.value);
      return kind === "saved" ? { kind, displayName: name.value } : { kind };
    } catch {
      return { kind: "unavailable" };
    }
  }
}
