import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type {
  PasswordVerifier,
  VerifyPasswordResult,
} from "../../../application/ports/outbound/password-verifier";
import { derivePassword } from "./scrypt";
import {
  passwordParameters,
  type PasswordHashProfile,
} from "./password-profile";

const recordSchema = z
  .object({
    version: z.literal(1),
    algorithm: z.literal("scrypt"),
    N: z.number().int(),
    r: z.literal(8),
    p: z.number().int(),
    salt: z.string().length(22),
    derivedKey: z.string().length(43),
  })
  .strict();

function decode(value: string, length: number): Buffer | undefined {
  if (/[^A-Za-z0-9_-]/u.test(value)) {
    return undefined;
  }
  const bytes = Buffer.from(value, "base64url");
  return bytes.byteLength === length && bytes.toString("base64url") === value
    ? bytes
    : undefined;
}
export class CryptoPasswordVerifier implements PasswordVerifier {
  constructor(private readonly profile: PasswordHashProfile = "standard-v1") {}
  async verify(
    password: string,
    record: string | undefined,
  ): Promise<VerifyPasswordResult> {
    const parameters = passwordParameters(this.profile);
    const dummy = {
      version: 1,
      algorithm: "scrypt",
      ...parameters,
      salt: Buffer.alloc(16).toString("base64url"),
      derivedKey: Buffer.alloc(32).toString("base64url"),
    };
    let value: unknown;
    try {
      value = record === undefined ? dummy : JSON.parse(record);
    } catch {
      return { kind: "unavailable" };
    }
    const parsed = recordSchema.safeParse(value);
    if (
      !parsed.success ||
      parsed.data.N !== parameters.N ||
      parsed.data.p !== parameters.p
    ) {
      return { kind: "unavailable" };
    }
    const salt = decode(parsed.data.salt, 16);
    const expected = decode(parsed.data.derivedKey, 32);
    if (!salt || !expected) {
      return { kind: "unavailable" };
    }
    const actual = await derivePassword(password, salt, this.profile);
    if (!actual) {
      return { kind: "unavailable" };
    }
    try {
      return {
        kind: "verified",
        matched: timingSafeEqual(actual, expected) && record !== undefined,
      };
    } finally {
      actual.fill(0);
      expected.fill(0);
    }
  }
}
