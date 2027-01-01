import type { GeneralLoginProof } from "../../../domain/general-login";
export interface AccountLoginRepository {
  readonly create: (proof: GeneralLoginProof) => Promise<boolean>;
}
