import { scrypt } from "node:crypto";
import {
  passwordParameters,
  type PasswordHashProfile,
} from "./password-profile";

let busy = false;
// Shared by creation and verification: no queue and at most one KDF per isolate.
export async function derivePassword(
  password: string,
  salt: Buffer,
  profile: PasswordHashProfile = "standard-v1",
): Promise<Buffer | undefined> {
  if (busy) {
    return undefined;
  }
  busy = true;
  const bytes = Buffer.from(password, "utf8");
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      scrypt(
        bytes,
        salt,
        32,
        {
          ...passwordParameters(profile),
          maxmem: (profile === "standard-v1" ? 64 : 4) * 1024 * 1024,
        },
        (error, key) => {
          if (error) {
            reject(error);
          } else {
            resolve(key);
          }
        },
      );
    });
  } catch {
    return undefined;
  } finally {
    bytes.fill(0);
    busy = false;
  }
}
