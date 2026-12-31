import { beforeAll, beforeEach, describe, it, expect } from "vitest";
import { env } from "cloudflare:workers";
import migration from "../migrations/0013_standard_logout_request.sql?raw";
import { D1StandardLogoutRequests } from "../src/adapter/outbound/d1/standard-logout-requests";
import {
  stageGeneralLogoutPage,
  confirmGeneralLogoutPage,
} from "../src/adapter/inbound/http/user-logout/page";
const keys = JSON.stringify({
    activePrivateJwk: { d: "fictional-purpose-secret" },
  }),
  origin = "https://localhost:8787";
const store = new D1StandardLogoutRequests(env.DB, keys);
beforeAll(async () => {
  for (const sql of migration.split(";").filter((s) => s.trim())) {
    await env.DB.prepare(sql).run();
  }
});
beforeEach(async () => {
  await env.DB.prepare("DELETE FROM standard_logout_request").run();
});
describe("standard request staging", () => {
  it("seals hints/state and consumes only once with the correct browser proof", async () => {
    const r = await store.stage({
      hint: "fictional-sensitive-hint",
      state: "fictional-sensitive-state",
    });
    expect(r.kind).toBe("staged");
    if (r.kind !== "staged") {
      return;
    }
    const rows = await env.DB.prepare(
      "SELECT * FROM standard_logout_request",
    ).all();
    expect(JSON.stringify(rows)).not.toContain("fictional-sensitive");
    expect(await store.consume(r.id, "A".repeat(43))).toEqual({
      kind: "invalid",
    });
    const outcomes = await Promise.all([
      store.consume(r.id, r.proof),
      store.consume(r.id, r.proof),
    ]);
    expect(outcomes.filter((v) => v.kind === "consumed")).toHaveLength(1);
    expect(outcomes.filter((v) => v.kind === "invalid")).toHaveLength(1);
  });
  it("rejects expired, backwards-clock and tampered records, and key rotation without executing logout", async () => {
    for (const mode of ["expired", "future", "tamper", "rotate"]) {
      const r = await store.stage({ clientId: "fictional-client" });
      if (r.kind !== "staged") {
        throw new Error("fixture staging");
      }
      if (mode === "expired") {
        await env.DB.prepare(
          "UPDATE standard_logout_request SET created_at_ms=0,expires_at_ms=600000 WHERE id=?",
        )
          .bind(r.id)
          .run();
      }
      if (mode === "future") {
        await env.DB.prepare(
          "UPDATE standard_logout_request SET created_at_ms=created_at_ms+600000,expires_at_ms=expires_at_ms+600000 WHERE id=?",
        )
          .bind(r.id)
          .run();
      }
      if (mode === "tamper") {
        await env.DB.prepare(
          "UPDATE standard_logout_request SET sealed_parameters='AA.BB' WHERE id=?",
        )
          .bind(r.id)
          .run();
      }
      const observed = await (
        mode === "rotate"
          ? new D1StandardLogoutRequests(
              env.DB,
              JSON.stringify({
                activePrivateJwk: { d: "another-fictional-secret" },
              }),
            )
          : store
      ).consume(r.id, r.proof);
      expect(observed.kind).toBe(
        mode === "expired" || mode === "future" ? "invalid" : "unavailable",
      );
    }
  });
  it("stages cross-site form POST without a session and rereads the cookie only on the clean GET", async () => {
    let saved: Readonly<Record<string, string>> | undefined;
    const stage = await stageGeneralLogoutPage(
      new Request(origin + "/oidc/logout", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Origin: "https://other.example.invalid",
          "Sec-Fetch-Site": "cross-site",
        },
        body: "state=public-state&id_token_hint=fictional-hint",
      }),
      origin,
      {
        execute: async (input) => {
          await Promise.resolve();
          saved = input.parameters;
          return {
            kind: "staged",
            id: "22222222-2222-4222-8222-222222222222",
            proof: "A".repeat(43),
          };
        },
      },
    );
    expect(stage.status).toBe(303);
    expect(stage.headers.get("Location")).not.toContain("hint");
    expect(stage.headers.get("Location")).not.toContain("public-state");
    expect(stage.headers.get("Set-Cookie")).toContain("HttpOnly");
    const location = stage.headers.get("Location");
    if (!location || !saved) {
      throw new Error("fixture redirect");
    }
    const parameters = saved;
    const page = await confirmGeneralLogoutPage(
      new Request(origin + location, {
        headers: {
          Cookie:
            "__Host-bansho_logout_request_22222222-2222-4222-8222-222222222222=" +
            "A".repeat(43) +
            "; __Host-bansho_user_session=" +
            "B".repeat(43),
        },
      }),
      origin,
      { execute: () => Promise.resolve({ kind: "consumed", parameters }) },
      {
        execute: async (input) => {
          await Promise.resolve();
          expect(input.sessionToken).toBe("B".repeat(43));
          expect(input.parameters.hint).toBe("fictional-hint");
          return { kind: "target-changed" };
        },
      },
    );
    expect(page.status).toBe(409);
    expect(await page.text()).not.toContain("fictional-hint");
    expect(page.headers.get("Set-Cookie")).not.toContain(
      "__Host-bansho_user_session=",
    );
  });
  it("does not call prepare when the independent stage proof is absent or the stage is expired", async () => {
    let calls = 0;
    for (const cookie of [
      "",
      "__Host-bansho_logout_request_22222222-2222-4222-8222-222222222222=" +
        "A".repeat(43),
    ]) {
      const response = await confirmGeneralLogoutPage(
        new Request(
          origin +
            "/oidc/logout/confirm?request=22222222-2222-4222-8222-222222222222",
          { headers: { Cookie: cookie } },
        ),
        origin,
        { execute: () => Promise.resolve({ kind: "invalid" }) },
        {
          execute: async () => {
            await Promise.resolve();
            calls++;
            return { kind: "unavailable" };
          },
        },
      );
      expect(response.status).toBeGreaterThanOrEqual(400);
    }
    expect(calls).toBe(0);
  });
});
