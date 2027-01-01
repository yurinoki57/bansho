import type { PasswordParameters } from "./password-record";

export type PasswordHashProfile = "standard-v1" | "test-light-v1";
const standard = Object.freeze({ N: 32768, r: 8, p: 3 } as const);
const testLight = Object.freeze({ N: 1024, r: 8, p: 1 } as const);
export function passwordParameters(
  profile: PasswordHashProfile,
): PasswordParameters {
  switch (profile) {
    case "standard-v1":
      return standard;
    case "test-light-v1":
      return testLight;
    default:
      throw new Error("Unsupported password hashing profile");
  }
}
