import { expect, it } from "vitest";
import { z } from "zod";
import { exports } from "cloudflare:workers";
import fixture from "../src/verification/kdf-worker";
const settings = {
  PUBLIC_ORIGIN: "https://localhost:8787",
  MEASUREMENT_FIXTURE: "kdf-v1",
};
it("never exposes the temporary measurement route in the normal application", async () => {
  expect(
    (await exports.default.fetch("https://localhost:8787/__verification/kdf"))
      .status,
  ).toBe(404);
});
it("rejects missing explicit fixture configuration and foreign or cross-site requests", async () => {
  expect(
    (
      await fixture.fetch(
        new Request("https://localhost:8787/__verification/kdf"),
        {},
      )
    ).status,
  ).toBe(503);
  for (const request of [
    new Request("https://foreign.example/__verification/kdf"),
    new Request("https://localhost:8787/__verification/kdf", {
      headers: { "Sec-Fetch-Site": "cross-site" },
    }),
  ]) {
    expect((await fixture.fetch(request, settings)).status).toBe(403);
  }
  expect(
    (await fixture.fetch(new Request("https://localhost:8787/admin"), settings))
      .status,
  ).toBe(404);
  const wrongMethod = await fixture.fetch(
    new Request("https://localhost:8787/__verification/kdf", {
      method: "POST",
    }),
    settings,
  );
  expect(wrongMethod.status).toBe(405);
  expect(wrongMethod.headers.get("Allow")).toBe("GET");
});
it("provides a non-KDF HTML context for the same-origin browser driver", async () => {
  const preparation = await fixture.fetch(
    new Request("https://localhost:8787/"),
    settings,
  );
  expect(preparation.status).toBe(200);
  expect(preparation.headers.get("Content-Type")).toBe(
    "text/html; charset=utf-8",
  );
  expect(preparation.headers.get("Cache-Control")).toBe("no-store");
  const policy = preparation.headers.get("Content-Security-Policy");
  expect(policy).toContain("default-src 'none'");
  expect(policy).toContain("connect-src 'self'");
  expect(policy).toContain("frame-ancestors 'none'");
  expect(await preparation.text()).not.toContain("<script");
  expect(
    (
      await fixture.fetch(
        new Request("https://localhost:8787/", { method: "POST" }),
        settings,
      )
    ).status,
  ).toBe(405);
  expect(
    (await fixture.fetch(new Request("https://foreign.example/"), settings))
      .status,
  ).toBe(403);
  // Preparing the document must leave the shared KDF execution slot available.
  expect(
    (
      await fixture.fetch(
        new Request("https://localhost:8787/__verification/kdf"),
        settings,
      )
    ).status,
  ).toBe(200);
});
it("runs the same KDF without a database and returns only elapsed time and completion", async () => {
  const response = await fixture.fetch(
    new Request("https://localhost:8787/__verification/kdf"),
    settings,
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const result: unknown = await response.json();
  const measured = z
    .object({ completed: z.literal(true), kdfWallMs: z.number().nonnegative() })
    .strict()
    .parse(result);
  expect(measured.completed).toBe(true);
  expect(JSON.stringify(result)).not.toContain("fictional-cloud-kdf-password");
});
it("does not queue two KDF executions in the same isolate", async () => {
  const responses = await Promise.all([
    fixture.fetch(
      new Request("https://localhost:8787/__verification/kdf"),
      settings,
    ),
    fixture.fetch(
      new Request("https://localhost:8787/__verification/kdf"),
      settings,
    ),
  ]);
  expect(responses.map((response) => response.status).sort()).toEqual([
    200, 503,
  ]);
});
