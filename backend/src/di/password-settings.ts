import type { PasswordHashProfile } from "../adapter/outbound/crypto/password-profile";
import { readPublicOrigin } from "./http-settings";

export function readPasswordHashProfile(
  value: unknown,
  target:
    | { readonly kind: "remote" }
    | {
        readonly kind: "local";
        readonly publicOrigin: unknown;
        readonly requestOrigin?: string;
      },
): PasswordHashProfile | undefined {
  if (value === undefined || value === "standard-v1") {
    return "standard-v1";
  }
  if (value !== "test-light-v1" || target.kind !== "local") {
    return undefined;
  }
  const origin = readPublicOrigin(target.publicOrigin);
  if (
    origin === undefined ||
    (target.requestOrigin !== undefined && target.requestOrigin !== origin)
  ) {
    return undefined;
  }
  return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname)
    ? "test-light-v1"
    : undefined;
}
