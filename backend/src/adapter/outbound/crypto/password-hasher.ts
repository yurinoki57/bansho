import type { PasswordRecord } from "./password-record";
import { randomBytes } from "node:crypto";
import type {
  HashPasswordResult,
  PasswordHasher,
} from "../../../application/ports/outbound/password-hasher";
import { derivePassword } from "./scrypt";
import {
  passwordParameters,
  type PasswordHashProfile,
} from "./password-profile";

export class CryptoPasswordHasher implements PasswordHasher {
  constructor(private readonly profile: PasswordHashProfile = "standard-v1") {}
  async hash(password: string): Promise<HashPasswordResult> {
    const salt = randomBytes(16);
    const key = await derivePassword(password, salt, this.profile);
    if (!key) {
      return { kind: "unavailable" };
    }
    try {
      return {
        kind: "hashed",
        record: JSON.stringify({
          version: 1,
          algorithm: "scrypt",
          ...passwordParameters(this.profile),
          salt: salt.toString("base64url"),
          derivedKey: key.toString("base64url"),
        } satisfies PasswordRecord),
      };
    } finally {
      key.fill(0);
    }
  }
}
