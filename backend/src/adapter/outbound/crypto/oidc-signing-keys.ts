import {
  CompactSign,
  compactVerify,
  importJWK,
  calculateJwkThumbprint,
  SignJWT,
} from "jose";
import { z } from "zod";
import { parseStrictJson } from "../../shared/strict-json";

const metadata = {
  kty: z.literal("RSA"),
  n: z.string(),
  e: z.string(),
  alg: z.literal("RS256").optional(),
  use: z.literal("sig").optional(),
  kid: z.string().optional(),
  ext: z.boolean().optional(),
};
const privateSchema = z
  .object({
    ...metadata,
    d: z.string(),
    p: z.string(),
    q: z.string(),
    dp: z.string(),
    dq: z.string(),
    qi: z.string(),
    key_ops: z.tuple([z.literal("sign")]).optional(),
  })
  .strict();
const publicSchema = z
  .object({
    ...metadata,
    key_ops: z.tuple([z.literal("verify")]).optional(),
  })
  .strict();
const keysSchema = z
  .object({
    activePrivateJwk: privateSchema,
    previousPublicJwks: z.array(publicSchema).max(2),
  })
  .strict();
export interface OidcVerificationKey {
  readonly kty: "RSA";
  readonly n: string;
  readonly e: string;
  readonly kid: string;
  readonly alg: "RS256";
  readonly use: "sig";
}
function unsignedInteger(value: string): Buffer {
  if (!/^[A-Za-z0-9_-]+$/u.test(value)) {
    throw new Error("Invalid signing configuration");
  }
  const bytes = Buffer.from(value, "base64url");
  if (bytes.toString("base64url") !== value || !bytes[0]) {
    throw new Error("Invalid signing configuration");
  }
  return bytes;
}
async function publicKey(
  value: z.infer<typeof publicSchema>,
): Promise<OidcVerificationKey> {
  const n = unsignedInteger(value.n);
  const bits = (n.length - 1) * 8 + 32 - Math.clz32(n[0] ?? 0);
  const e = unsignedInteger(value.e);
  const exponent = BigInt("0x" + e.toString("hex"));
  if (bits < 2048 || bits > 8192 || exponent < 3n || exponent % 2n === 0n) {
    throw new Error("Invalid signing configuration");
  }
  const minimal = { kty: "RSA", n: value.n, e: value.e };
  await importJWK(minimal, "RS256");
  const kid = await calculateJwkThumbprint(minimal, "sha256");
  if (value.kid !== undefined && value.kid !== kid) {
    throw new Error("Invalid signing configuration");
  }
  return Object.freeze({
    ...minimal,
    kty: "RSA",
    kid,
    alg: "RS256",
    use: "sig",
  });
}

/** 秘密鍵を閉じ込め、RS256とthumbprintのkidを固定するJOSE Adapter。 */
export class JoseOidcSigningKeys {
  readonly #privateKey: CryptoKey;
  private constructor(
    privateKey: CryptoKey,
    readonly publicKeys: readonly OidcVerificationKey[],
  ) {
    this.#privateKey = privateKey;
  }
  static async load(text: string): Promise<JoseOidcSigningKeys | undefined> {
    try {
      const raw = keysSchema.parse(parseStrictJson(text, 65536));
      const active = await publicKey({
        ...raw.activePrivateJwk,
        key_ops: ["verify"],
      });
      for (const field of ["d", "p", "q", "dp", "dq", "qi"] as const) {
        unsignedInteger(raw.activePrivateJwk[field]);
      }
      const secret = raw.activePrivateJwk;
      const privateKey = await importJWK(
        {
          kty: "RSA",
          n: secret.n,
          e: secret.e,
          d: secret.d,
          p: secret.p,
          q: secret.q,
          dp: secret.dp,
          dq: secret.dq,
          qi: secret.qi,
          alg: "RS256",
          use: "sig",
          key_ops: ["sign"],
          ext: false,
        },
        "RS256",
      );
      if (!(privateKey instanceof CryptoKey) || privateKey.type !== "private") {
        return undefined;
      }
      const proof = await new CompactSign(
        new TextEncoder().encode("bansho-key-check"),
      )
        .setProtectedHeader({ alg: "RS256", kid: active.kid })
        .sign(privateKey);
      await compactVerify(proof, await importJWK(active, "RS256"), {
        algorithms: ["RS256"],
      });
      const previous = await Promise.all(raw.previousPublicJwks.map(publicKey));
      const keys = [active, ...previous];
      if (new Set(keys.map((key) => key.kid)).size !== keys.length) {
        return undefined;
      }
      return new JoseOidcSigningKeys(privateKey, Object.freeze(keys));
    } catch {
      // 設定・鍵は外部入力。元値や暗号ライブラリの例外を応答・ログへ出さない。
      return undefined;
    }
  }
  async sign(
    payload: Readonly<Record<string, unknown>>,
  ): Promise<
    | { readonly kind: "signed"; readonly token: string }
    | { readonly kind: "unavailable" }
  > {
    try {
      const active = this.publicKeys[0];
      if (!active) {
        return { kind: "unavailable" };
      }
      const kid = active.kid;
      const token = await new SignJWT({ ...payload })
        .setProtectedHeader({ alg: "RS256", kid })
        .sign(this.#privateKey);
      return { kind: "signed", token };
    } catch {
      return { kind: "unavailable" };
    }
  }
}
