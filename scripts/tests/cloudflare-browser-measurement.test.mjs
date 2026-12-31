import { test } from "node:test";
import { performance } from "node:perf_hooks";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { setTimeout as delay } from "node:timers/promises";
const source = await readFile(
  new URL("../cloudflare-browser-measurement.mjs", import.meta.url),
  "utf8",
);
async function driver({
  statuses = [],
  login = false,
  extraResponseField = false,
} = {}) {
  let requests = 0;
  let measurements = 0;
  let active = 0;
  let maximum = 0;
  const origin = "https://example-worker.example-account.workers.dev";
  const context = {
    location: { origin },
    performance,
    AbortSignal,
    document: {
      getElementById: (id) => ({
        value:
          id === "password" ? "fictional-driver-password" : "fixture-admin",
      }),
    },
    DOMParser: class {
      parseFromString(text) {
        const id = text.padEnd(43, "A");
        return {
          getElementById: () => ({
            dataset: { requestId: id, csrfToken: ("z" + text).padEnd(43, "A") },
          }),
        };
      }
    },
    fetch: async (url, options) => {
      assert.equal(new URL(url).origin, origin);
      assert.equal(options.credentials, "same-origin");
      assert.equal(options.redirect, "error");
      requests++;
      active++;
      maximum = Math.max(maximum, active);
      await delay(1);
      active--;
      if (url.endsWith("/admin/login") && options.method !== "POST") {
        return new Response(String(requests), {
          status: 200,
          headers: { "Content-Type": "text/html" },
        });
      }
      const status = statuses[measurements++] ?? 200;
      return Response.json(
        login
          ? {
              next: "/admin",
              ...(extraResponseField
                ? { unknown: "fixture-secret-response" }
                : {}),
            }
          : { completed: status === 200, kdfWallMs: 123 },
        { status },
      );
    },
  };
  runInNewContext(source, context);
  return {
    api: context.banshoMeasurements,
    origin,
    counts: () => ({ requests, measurements, maximum }),
  };
}
test("loading the driver creates no requests, checks exact Origin and enforces phase order", async () => {
  const f = await driver();
  assert.equal(f.counts().requests, 0);
  assert.throws(() => f.api.configure("https://foreign.example.workers.dev"));
  f.api.configure(f.origin);
  await assert.rejects(f.api.run("kdf", "parallel"));
  assert.equal(f.counts().requests, 0);
});
test("a complete run is bounded to 21 requests and two concurrent executions", async () => {
  const f = await driver();
  f.api.configure(f.origin);
  for (const phase of ["single", "serial", "parallel"]) {
    await f.api.run("kdf", phase);
  }
  assert.equal(f.counts().measurements, 21);
  assert.equal(f.counts().maximum, 2);
  await assert.rejects(f.api.run("kdf", "serial"));
});
test("initial failure stops immediately; sustained 503 pairs stop before the full budget", async () => {
  const f = await driver({ statuses: [503] });
  f.api.configure(f.origin);
  const result = await f.api.run("kdf", "single");
  assert.equal(result.stopped, true);
  assert.equal(f.counts().measurements, 1);
  await assert.rejects(f.api.run("kdf", "serial"));
  const g = await driver({
    statuses: [...Array(11).fill(200), 200, 503, 200, 503],
  });
  g.api.configure(g.origin);
  for (const phase of ["single", "serial", "parallel"]) {
    await g.api.run("kdf", phase);
  }
  assert.equal(g.counts().measurements, 15);
  assert.equal(g.api.report().stopped, true);
});
test("login preparation is separate and reports contain neither credentials nor request proofs", async () => {
  const f = await driver({ login: true });
  f.api.configure(f.origin);
  await f.api.prepareLogin();
  assert.equal(f.counts().requests, 21);
  const result = await f.api.run("login", "single");
  assert.equal(result.stopped, false);
  assert.equal(f.counts().measurements, 1);
  const report = JSON.stringify(f.api.finish());
  for (const secret of [
    "fictional-driver-password",
    "fixture-admin",
    "requestId",
    "csrfToken",
  ]) {
    assert.ok(!report.includes(secret));
  }
  await assert.rejects(f.api.run("login", "serial"));
});

test("a contract-changing success response stops without exporting the raw response", async () => {
  const f = await driver({ login: true, extraResponseField: true });
  f.api.configure(f.origin);
  await f.api.prepareLogin();
  const result = await f.api.run("login", "single");
  assert.equal(result.stopped, true);
  assert.equal(f.counts().measurements, 1);
  assert.ok(!JSON.stringify(result).includes("fixture-secret-response"));
});
