import { CheckOidcAvailabilityUseCase } from "../src/application/use_cases/oidc/check-oidc-availability";
import type { LoadOidcProviderSettingsResult } from "../src/application/ports/outbound/oidc-provider-settings";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { env } from "cloudflare:workers";
import { generateKeyPair, exportJWK, type JWK } from "jose";
import { createHash, createPublicKey, verify } from "node:crypto";
import {
  OidcIssuer,
  OidcClientRegistration,
} from "../src/domain/oidc-registration";
import { JoseOidcSigningKeys } from "../src/adapter/outbound/crypto/oidc-signing-keys";
import { SecretOidcProviderSettings } from "../src/adapter/outbound/configuration/oidc-provider-settings";
import { parseStrictJson } from "../src/adapter/shared/strict-json";
import { OidcProviderService } from "../src/application/services/oidc-provider-service";
import { GetOidcDiscoveryUseCase } from "../src/application/use_cases/oidc/get-oidc-discovery";
import { GetOidcJwksUseCase } from "../src/application/use_cases/oidc/get-oidc-jwks";
import { getOidcDiscovery } from "../src/adapter/inbound/http/oidc/discovery";
import { getOidcJwks } from "../src/adapter/inbound/http/oidc/jwks";
import worker from "../src/index";
function required<T>(value: T | undefined): T {
  if (value === undefined) {
    throw new Error("Missing fictional test fixture");
  }
  return value;
}
const origin = "https://localhost:8787";
const client = {
  clientId: "fixture-client",
  clientSecretHash: "1".repeat(64),
  displayName: "架空の保護対象",
  resourceOrigin: "https://resource.example.test",
  redirectUri: "https://resource.example.test/oauth2/callback",
  resourceAudience: "fixture-resource",
};
let active: JWK, previous: JWK, previousPublic: JWK, activePublic: JWK;
beforeAll(async () => {
  const first = await generateKeyPair("RS256", {
    modulusLength: 2048,
    extractable: true,
  });
  const second = await generateKeyPair("RS256", {
    modulusLength: 2048,
    extractable: true,
  });
  active = await exportJWK(first.privateKey);
  activePublic = await exportJWK(first.publicKey);
  previous = await exportJWK(second.privateKey);
  previousPublic = await exportJWK(second.publicKey);
});
function keysText(
  activePrivateJwk: unknown = active,
  previousPublicJwks: readonly unknown[] = [previousPublic],
): string {
  return JSON.stringify({ activePrivateJwk, previousPublicJwks });
}
function bindings(): {
  readonly PUBLIC_ORIGIN: string;
  readonly OIDC_ENABLED: string;
  readonly OIDC_CONFIG: string;
  readonly OIDC_SIGNING_KEYS: string;
} {
  return {
    PUBLIC_ORIGIN: origin,
    OIDC_ENABLED: "true",
    OIDC_CONFIG: JSON.stringify(client),
    OIDC_SIGNING_KEYS: keysText(),
  };
}
function service(
  implementation: "foundation" | "complete" = "complete",
): OidcProviderService {
  return new OidcProviderService(
    new SecretOidcProviderSettings(bindings()),
    implementation,
  );
}
describe("registered OP and confidential client", () => {
  it("binds the callback to the canonical registered resource without normalization", () => {
    const issuer = required(OidcIssuer.create(origin));
    expect(OidcClientRegistration.create(issuer, client)?.redirectUri).toBe(
      client.redirectUri,
    );
    expect(issuer.matches(origin)).toBe(true);
    expect(issuer.matches("https://spoofed.example.test")).toBe(false);
  });
  it.each([
    "http://issuer.test",
    "https://issuer.test/",
    "https://issuer.test:443",
    "HTTPS://issuer.test",
    " https://issuer.test",
    "https://user@issuer.test",
    "https://issuer.test/path",
    "https://issuer.test?x=1",
  ])("rejects noncanonical issuer %s", (value) => {
    expect(OidcIssuer.create(value)).toBeUndefined();
  });
  it.each([
    { clientId: "" },
    { clientId: "has space" },
    { clientId: "a".repeat(65) },
    { clientSecretHash: "not-a-hash" },
    { clientSecretHash: "A".repeat(64) },
    { resourceAudience: "other/resource" },
    { displayName: "" },
    { displayName: "a".repeat(101) },
    { displayName: "bad\nname" },
    { displayName: "\ud800" },
    { resourceOrigin: "http://resource.example.test" },
    {
      resourceOrigin: "https://resource.example.test:8443",
      redirectUri: "https://resource.example.test:8443/oauth2/callback",
    },
    { redirectUri: client.redirectUri + "?next=evil" },
    { redirectUri: client.redirectUri + "#fragment" },
    { redirectUri: "https://other.example.test/oauth2/callback" },
    { redirectUri: "https://resource.example.test/oauth2/%63allback" },
  ])("rejects invalid registration %#", (patch) => {
    expect(
      OidcClientRegistration.create(required(OidcIssuer.create(origin)), {
        ...client,
        ...patch,
      }),
    ).toBeUndefined();
  });
  it("permits non-default resource ports only for an explicit loopback isolation origin", () => {
    const local = {
      ...client,
      resourceOrigin: "https://localhost:8443",
      redirectUri: "https://localhost:8443/oauth2/callback",
    };
    expect(
      OidcClientRegistration.create(required(OidcIssuer.create(origin)), local),
    ).toBeDefined();
    expect(
      OidcClientRegistration.create(
        required(OidcIssuer.create("https://op.example.test")),
        local,
      ),
    ).toBeUndefined();
  });
  it.each([undefined, "false", "", "TRUE", "1"])(
    "fails closed with disabled or invalid enable setting %s",
    async (flag) => {
      const { OIDC_ENABLED: enabled, ...rest } = bindings();
      expect(enabled).toBe("true");
      const result = await new SecretOidcProviderSettings({
        ...rest,
        ...(flag === undefined ? {} : { OIDC_ENABLED: flag }),
      }).load();
      expect(result).toEqual({ kind: "unavailable" });
    },
  );
  it.each([
    "",
    "{}",
    "[]",
    "null",
    JSON.stringify({ ...client, unknown: true }),
    JSON.stringify({ ...client, clientId: 1 }),
    '{"clientId":"first",' + JSON.stringify(client).slice(1),
  ])(
    "rejects incomplete, unknown or duplicate configuration %#",
    async (text) => {
      expect(
        await new SecretOidcProviderSettings({
          ...bindings(),
          OIDC_CONFIG: text,
        }).load(),
      ).toEqual({ kind: "unavailable" });
    },
  );
  it("validates every secret before returning any publication settings", async () => {
    expect(
      await new SecretOidcProviderSettings({
        ...bindings(),
        OIDC_SIGNING_KEYS: "invalid",
      }).load(),
    ).toEqual({ kind: "unavailable" });
    const result = await new SecretOidcProviderSettings(bindings()).load();
    expect(result.kind).toBe("configured");
    if (result.kind === "configured") {
      expect(result.registry.single()?.clientId).toBe(client.clientId);
      expect(result.publicKeys).toHaveLength(2);
      expect(JSON.stringify(result)).not.toContain('"d":');
    }
  });
});
describe("strict secret JSON", () => {
  it("detects escaped aliases and duplicate keys inside arrays or nested objects", () => {
    for (const text of [
      '{"x":1,"\\u0078":2}',
      '{"array":[{"x":1,"x":2}]}',
      '{"a":{"x":1},"a":{}}',
    ]) {
      expect(() => parseStrictJson(text, 1000)).toThrow();
    }
    expect(
      parseStrictJson('{"x":"{\\"x\\":}","a":[{"x":1},{"x":2}]}', 1000),
    ).toEqual({ x: '{"x":}', a: [{ x: 1 }, { x: 2 }] });
  });
  it("rejects excessive bytes, invalid Unicode and malformed JSON", () => {
    expect(() => parseStrictJson('"架空"', 3)).toThrow();
    expect(() => parseStrictJson('"\ud800"', 1000)).toThrow();
    expect(() => parseStrictJson('{"x":}', 1000)).toThrow();
  });
});
describe("RS256 key boundary", () => {
  it("signs with the active kid and verifies with independent node crypto", async () => {
    const keys = await JoseOidcSigningKeys.load(keysText());
    expect(keys).toBeDefined();
    const signed = await required(keys).sign({
      iss: origin,
      sub: "fictional-sub",
      aud: client.clientId,
      iat: 1,
      exp: 301,
    });
    expect(signed.kind).toBe("signed");
    if (signed.kind === "signed") {
      const [header, payload, signature] = signed.token.split(".");
      expect(
        JSON.parse(Buffer.from(required(header), "base64url").toString()),
      ).toEqual({
        alg: "RS256",
        kid: required(required(keys).publicKeys[0]).kid,
      });
      expect(
        verify(
          "RSA-SHA256",
          Buffer.from(required(header) + "." + required(payload)),
          createPublicKey({ key: activePublic, format: "jwk" }),
          Buffer.from(required(signature), "base64url"),
        ),
      ).toBe(true);
      expect(
        verify(
          "RSA-SHA256",
          Buffer.from(required(header) + "." + required(payload)),
          createPublicKey({ key: previousPublic, format: "jwk" }),
          Buffer.from(required(signature), "base64url"),
        ),
      ).toBe(false);
    }
    expect(Object.isFrozen(required(keys).publicKeys)).toBe(true);
    for (const key of required(keys).publicKeys) {
      expect(Object.keys(key).sort()).toEqual([
        "alg",
        "e",
        "kid",
        "kty",
        "n",
        "use",
      ]);
      expect(key.kid).toMatch(/^[A-Za-z0-9_-]{43}$/u);
      expect(key.kid).toBe(
        createHash("sha256")
          .update(JSON.stringify({ e: key.e, kty: key.kty, n: key.n }))
          .digest("base64url"),
      );
    }
    expect(JSON.stringify(keys)).not.toContain('"d":');
  });
  it("changes the signing key while retaining the old public key for verification", async () => {
    const first = required(await JoseOidcSigningKeys.load(keysText()));
    const rotated = required(
      await JoseOidcSigningKeys.load(keysText(previous, [activePublic])),
    );
    expect(required(rotated.publicKeys[0]).kid).toBe(
      required(first.publicKeys[1]).kid,
    );
    expect(required(rotated.publicKeys[1]).kid).toBe(
      required(first.publicKeys[0]).kid,
    );
    for (const signer of [first, rotated]) {
      const signed = await signer.sign({ sub: "fictional-sub" });
      expect(signed.kind).toBe("signed");
      if (signed.kind === "signed") {
        const [header, payload, signature] = signed.token.split(".");
        const parsed = z
          .object({ kid: z.string() })
          .parse(
            JSON.parse(Buffer.from(required(header), "base64url").toString()),
          );
        const published = required(
          rotated.publicKeys.find((key) => key.kid === parsed.kid),
        );
        expect(
          verify(
            "RSA-SHA256",
            Buffer.from(required(header) + "." + required(payload)),
            createPublicKey({ key: published, format: "jwk" }),
            Buffer.from(required(signature), "base64url"),
          ),
        ).toBe(true);
      }
    }
  });
  it.each(["d", "p", "q", "dp", "dq", "qi"] as const)(
    "rejects a public key containing private field %s",
    async (field) => {
      expect(
        await JoseOidcSigningKeys.load(
          keysText(active, [{ ...previousPublic, [field]: active[field] }]),
        ),
      ).toBeUndefined();
    },
  );
  it("rejects weak, malformed, mismatched, duplicate or incorrectly labelled keys", async () => {
    for (const value of [
      { ...active, n: required(active.n).slice(0, 100) },
      { ...active, n: required(active.n) + "=" },
      {
        ...active,
        n: Buffer.concat([
          Buffer.from([0]),
          Buffer.from(required(active.n), "base64url"),
        ]).toString("base64url"),
      },
      { ...active, e: "Ag" },
      { ...active, d: "" },
      { ...active, n: previousPublic.n },
      { ...active, alg: "HS256" },
      { ...active, use: "enc" },
      { ...active, kid: "chosen-by-input" },
      { ...active, key_ops: ["verify"] },
      { ...active, jku: "https://unknown.example.test" },
    ]) {
      expect(await JoseOidcSigningKeys.load(keysText(value))).toBeUndefined();
    }
    expect(
      await JoseOidcSigningKeys.load(keysText(active, [activePublic])),
    ).toBeUndefined();
    expect(
      await JoseOidcSigningKeys.load(
        keysText(active, [previousPublic, previousPublic]),
      ),
    ).toBeUndefined();
    expect(
      await JoseOidcSigningKeys.load(
        keysText(active, [previousPublic, previousPublic, previousPublic]),
      ),
    ).toBeUndefined();
    expect(
      await JoseOidcSigningKeys.load(
        JSON.stringify({
          activePrivateJwk: active,
          previousPublicJwks: [],
          unknown: true,
        }),
      ),
    ).toBeUndefined();
    expect(
      await JoseOidcSigningKeys.load(
        '{"activePrivateJwk":{},' + keysText().slice(1),
      ),
    ).toBeUndefined();
  });
});
describe("Discovery and JWKS publication", () => {
  it("checks availability before every general operation while reusing only static configuration", async () => {
    let reads = 0;
    const settings = new SecretOidcProviderSettings(bindings());
    const provider = new OidcProviderService(
      {
        load: (): Promise<LoadOidcProviderSettingsResult> => {
          reads++;
          return settings.load();
        },
      },
      "complete",
    );
    const check = new CheckOidcAvailabilityUseCase(provider);
    expect(await check.execute({ requestOrigin: origin })).toEqual({
      kind: "available",
    });
    expect(
      (
        await new GetOidcDiscoveryUseCase(provider).execute({
          requestOrigin: origin,
        })
      ).kind,
    ).toBe("available");
    expect(
      (
        await new GetOidcJwksUseCase(provider).execute({
          requestOrigin: origin,
        })
      ).kind,
    ).toBe("available");
    expect(reads).toBe(1);
    expect(
      await check.execute({ requestOrigin: "https://other.example.test" }),
    ).toEqual({ kind: "unavailable" });
  });
  it("retries unavailable static configuration instead of preserving a transient failure", async () => {
    let reads = 0;
    const settings = new SecretOidcProviderSettings(bindings());
    const provider = new OidcProviderService(
      {
        load: (): Promise<LoadOidcProviderSettingsResult> => {
          reads++;
          return reads === 1
            ? Promise.resolve({ kind: "unavailable" })
            : settings.load();
        },
      },
      "complete",
    );
    const check = new CheckOidcAvailabilityUseCase(provider);
    expect(await check.execute({ requestOrigin: origin })).toEqual({
      kind: "unavailable",
    });
    expect(await check.execute({ requestOrigin: origin })).toEqual({
      kind: "available",
    });
    expect(reads).toBe(2);
  });
  it("refuses general operations with invalid registration or keys", async () => {
    for (const patch of [{ OIDC_CONFIG: "{}" }, { OIDC_SIGNING_KEYS: "{}" }]) {
      const check = new CheckOidcAvailabilityUseCase(
        new OidcProviderService(
          new SecretOidcProviderSettings({ ...bindings(), ...patch }),
          "complete",
        ),
      );
      expect(await check.execute({ requestOrigin: origin })).toEqual({
        kind: "unavailable",
      });
    }
  });

  it("returns metadata from the fixed issuer and no client secret or private key", async () => {
    const read = new GetOidcDiscoveryUseCase(service());
    const response = await getOidcDiscovery(
      new Request(origin + "/.well-known/openid-configuration"),
      read,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const text = await response.text();
    const document = z.record(z.string(), z.unknown()).parse(JSON.parse(text));
    expect(document.issuer).toBe(origin);
    expect(document.token_endpoint).toBe(origin + "/oidc/token");
    expect(document.jwks_uri).toBe(origin + "/oidc/jwks");
    expect(document.introspection_endpoint).toBe(origin + "/oidc/introspect");
    expect(document.response_types_supported).toEqual(["code"]);
    expect(document.grant_types_supported).toEqual(["authorization_code"]);
    expect(document.id_token_signing_alg_values_supported).toEqual(["RS256"]);
    expect(document.code_challenge_methods_supported).toEqual(["S256"]);
    expect(document.scopes_supported).toEqual(["openid", "profile"]);
    expect(document.claims_supported).not.toContain("email");
    expect(text).not.toContain(client.clientSecretHash);
    expect(text).not.toContain('"d":');
    expect(text).not.toContain("end_session_endpoint");
  });
  it("exports only current and previous public keys with no cookies", async () => {
    const response = await getOidcJwks(
      new Request(origin + "/oidc/jwks"),
      new GetOidcJwksUseCase(service()),
    );
    expect(response.status).toBe(200);
    const body = z
      .object({ keys: z.array(z.record(z.string(), z.unknown())) })
      .parse(await response.json());
    expect(body.keys).toHaveLength(2);
    expect(body.keys.map((key) => Object.keys(key).sort())).toEqual(
      Array.from({ length: 2 }, () => ["alg", "e", "kid", "kty", "n", "use"]),
    );
    expect(response.headers.get("Set-Cookie")).toBeNull();
  });
  it("rejects a different request issuer and unsupported methods", async () => {
    for (const [path, handler, read] of [
      [
        "/.well-known/openid-configuration",
        getOidcDiscovery,
        new GetOidcDiscoveryUseCase(service()),
      ],
    ] as const) {
      expect(
        (
          await handler(
            new Request("https://spoofed.example.test" + path),
            read,
          )
        ).status,
      ).toBe(503);
      const response = await handler(
        new Request(origin + path, { method: "POST" }),
        read,
      );
      expect(response.status).toBe(405);
      expect(response.headers.get("Allow")).toBe("GET");
    }
    expect(
      (
        await getOidcJwks(
          new Request("https://spoofed.example.test/oidc/jwks"),
          new GetOidcJwksUseCase(service()),
        )
      ).status,
    ).toBe(503);
    const response = await getOidcJwks(
      new Request(origin + "/oidc/jwks", { method: "POST" }),
      new GetOidcJwksUseCase(service()),
    );
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET");
  });
  it("returns unavailable even for unsupported methods when configuration is invalid", async () => {
    const provider = new OidcProviderService(
      new SecretOidcProviderSettings({ ...bindings(), OIDC_CONFIG: "{}" }),
      "complete",
    );
    const request = new Request(origin + "/oidc/jwks", { method: "POST" });
    expect(
      (await getOidcJwks(request, new GetOidcJwksUseCase(provider))).status,
    ).toBe(503);
    expect(
      (
        await getOidcDiscovery(
          new Request(origin + "/.well-known/openid-configuration", {
            method: "POST",
          }),
          new GetOidcDiscoveryUseCase(provider),
        )
      ).status,
    ).toBe(503);
  });
  it("does not load configuration in an incomplete implementation", async () => {
    const provider = new OidcProviderService(
      {
        load: (): Promise<never> =>
          Promise.reject(new Error("Must not read secrets")),
      },
      "foundation",
    );
    expect(
      await new GetOidcDiscoveryUseCase(provider).execute({
        requestOrigin: origin,
      }),
    ).toEqual({ kind: "unavailable" });
    expect(
      await new GetOidcJwksUseCase(provider).execute({ requestOrigin: origin }),
    ).toEqual({ kind: "unavailable" });
  });
  it("advertises implemented OP capabilities only with valid explicit configuration", async () => {
    const request = new Request(origin + "/.well-known/openid-configuration");
    const good = await worker.fetch(request, { ...env, ...bindings() });
    expect(good.status).toBe(200);
    expect(await good.json()).toMatchObject({
      issuer: origin,
      authorization_endpoint: origin + "/oidc/authorize",
      token_endpoint: origin + "/oidc/token",
      response_modes_supported: ["query", "form_post"],
    });
    expect(
      (
        await worker.fetch(request, {
          ...env,
          ...bindings(),
          OIDC_ENABLED: "false",
        })
      ).status,
    ).toBe(503);
    const login = await worker.fetch(
      new Request(origin + "/login?request=invalid"),
      { ...env, ...bindings(), OIDC_ENABLED: "false" },
    );
    expect(login.status).toBe(503);
    expect(await login.text()).toContain('data-page="user-login-unavailable"');
  });
  it("invalid provider configuration closes every public OP path before D1 access", async () => {
    const database = new Proxy(env.DB, {
      get(): never {
        throw new Error("D1 must not be accessed");
      },
    });
    for (const path of [
      "/.well-known/openid-configuration",
      "/oidc/jwks",
      "/oidc/authorize",
      "/oidc/continue",
      "/oidc/token",
      "/oidc/userinfo",
      "/oidc/introspect",
      "/login",
      "/api/user/login",
    ]) {
      for (const method of ["GET", "POST"]) {
        const response = await worker.fetch(
          new Request(origin + path, { method }),
          { ...env, ...bindings(), OIDC_CONFIG: "{}", DB: database },
        );
        expect(response.status).toBe(503);
        expect(response.headers.get("Cache-Control")).toBe("no-store");
        expect(response.headers.get("Set-Cookie")).toBeNull();
      }
    }
    const admin = await worker.fetch(
      new Request(origin + "/api/admin/session"),
      { ...env, ...bindings(), OIDC_CONFIG: "{}", DB: database },
    );
    expect(admin.status).toBe(401);
  });
});

it("advertises logout and sid only after explicit enablement with a registered post-logout URI", async () => {
  const b = bindings();
  for (const enabled of [undefined, "false", "true"]) {
    for (const registered of [false, true]) {
      const runtime = {
        ...env,
        ...b,
        ...(enabled === undefined ? {} : { OIDC_LOGOUT_ENABLED: enabled }),
        OIDC_CONFIG: JSON.stringify({
          ...client,
          ...(registered
            ? {
                postLogoutRedirectUris: [
                  client.resourceOrigin + "/bansho/logout/callback",
                ],
              }
            : {}),
        }),
      };
      const response = await worker.fetch(
        new Request(origin + "/.well-known/openid-configuration"),
        runtime,
      );
      if (enabled === "true" && !registered) {
        expect(response.status).toBe(503);
        continue;
      }
      expect(response.status).toBe(200);
      const metadata = z
        .object({
          end_session_endpoint: z.string().optional(),
          claims_supported: z.array(z.string()),
        })
        .parse(await response.json());
      expect(metadata.end_session_endpoint).toBe(
        enabled === "true" && registered ? origin + "/oidc/logout" : undefined,
      );
      expect(metadata.claims_supported.includes("sid")).toBe(
        enabled === "true" && registered,
      );
    }
  }
});

describe("versioned RP registrations", () => {
  const clients = Array.from({ length: 9 }, (_, i) => {
    const resourceOrigin = "https://rp" + String(i) + ".example.test";
    return {
      ...client,
      resourceOrigin,
      redirectUri: resourceOrigin + "/oauth2/callback",
      clientId: "id" + String(i),
      resourceAudience: "aud" + String(i),
      displayName: "RP" + String(i),
      clientSecretHash: String(i).repeat(64),
    };
  });
  const load = (
    OIDC_CONFIG: string,
  ): ReturnType<SecretOidcProviderSettings["load"]> =>
    new SecretOidcProviderSettings({ ...bindings(), OIDC_CONFIG }).load();
  it("selects by exact ID independently of position and enables the common provider", async () => {
    for (const size of [1, 2, 8]) {
      const raw = JSON.stringify({
        version: 2,
        clients: clients.slice(0, size).reverse(),
      }).padEnd(16384);
      const result = await load(raw);
      expect(result.kind).toBe("configured");
      if (result.kind === "configured") {
        expect(result.registry.find("id0")?.resourceAudience).toBe("aud0");
        expect(result.registry.find("ID0")).toBeUndefined();
        expect(result.registry.single()?.clientId).toBe(
          size === 1 ? "id0" : undefined,
        );
        const provider = new OidcProviderService(
          { load: (): Promise<typeof result> => Promise.resolve(result) },
          "complete",
        );
        expect((await provider.readRegistry(origin)).kind).toBe("ready");
      }
      expect(await load(raw + " ")).toEqual({ kind: "unavailable" });
    }
  });
  it("allows shared origins and binds several callbacks to one client", async () => {
    const a = required(clients[0]),
      b = required(clients[1]),
      uri = a.resourceOrigin + "/b/login";
    const result = await load(
      JSON.stringify({
        version: 2,
        clients: [
          a,
          {
            ...b,
            resourceOrigin: a.resourceOrigin,
            redirectUri: undefined,
            redirectUris: [uri, a.redirectUri],
            postLogoutRedirectUris: [
              a.resourceOrigin + "/b/end",
              a.resourceOrigin + "/b/done",
            ],
          },
        ],
      }),
    );
    expect(result.kind).toBe("configured");
    if (result.kind === "configured") {
      expect(result.registry.find(a.clientId)?.redirectUris).not.toContain(uri);
      expect(result.registry.find(b.clientId)?.redirectUris).toContain(uri);
    }
  });
  it("rejects collisions, malformed entries and invalid shapes as a whole", async () => {
    const a = required(clients[0]),
      b = required(clients[1]);
    for (const patch of [
      { clientId: a.clientId },
      { resourceAudience: a.resourceAudience },
      { clientId: a.resourceAudience },
      { resourceAudience: a.clientId },
      { displayName: a.displayName },
      { clientSecretHash: a.clientSecretHash },

      { resourceOrigin: origin, redirectUri: origin + "/oauth2/callback" },
      { redirectUri: a.redirectUri },
      { unknown: true },
      { clientId: undefined },
    ]) {
      expect(
        await load(
          JSON.stringify({ version: 2, clients: [a, { ...b, ...patch }] }),
        ),
      ).toEqual({ kind: "unavailable" });
    }
    for (const config of [
      { version: 1, clients: [a] },
      { version: 2, clients: [] },
      { version: 2, clients },
      { version: 2, clients: [a], ...b },
      [a],
    ]) {
      expect(await load(JSON.stringify(config))).toEqual({
        kind: "unavailable",
      });
    }
    expect(
      await load(
        '{"version":2,"version":2,"clients":' + JSON.stringify([a]) + "}",
      ),
    ).toEqual({ kind: "unavailable" });
  });
});
