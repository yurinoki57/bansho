import { describe, expect, it } from "vitest";
import { env, exports } from "cloudflare:workers";
import { scrypt, timingSafeEqual } from "node:crypto";

function derive(password: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      Buffer.alloc(16, 1),
      32,
      { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (error, key) => {
        if (error) {
          reject(error);
        } else {
          resolve(key);
        }
      },
    );
  });
}

describe("Workers execution environment", () => {
  it("rejects authentication endpoints outside the defined contract", async () => {
    const response = await exports.default.fetch(
      "https://localhost:8787/api/admin/register",
    );
    expect(response.status).toBe(404);
  });

  it("persists through a real local D1 binding and rolls back a failed batch", async () => {
    await env.DB.prepare(
      "CREATE TABLE runtime_probe (id INTEGER PRIMARY KEY, value TEXT NOT NULL)",
    ).run();
    await env.DB.prepare("INSERT INTO runtime_probe VALUES (?, ?)")
      .bind(1, "fictional")
      .run();
    expect(
      await env.DB.prepare("SELECT value FROM runtime_probe WHERE id = ?")
        .bind(1)
        .first("value"),
    ).toBe("fictional");
    await expect(
      env.DB.batch([
        env.DB.prepare("INSERT INTO runtime_probe VALUES (?, ?)").bind(
          2,
          "rollback",
        ),
        env.DB.prepare("INSERT INTO runtime_probe VALUES (?, ?)").bind(
          1,
          "duplicate",
        ),
      ]),
    ).rejects.toThrow();
    expect(
      await env.DB.prepare("SELECT COUNT(*) AS count FROM runtime_probe").first(
        "count",
      ),
    ).toBe(1);
  });

  it("supports the selected scrypt parameters inside workerd", async () => {
    const first = await derive("fictional-runtime-password");
    const same = await derive("fictional-runtime-password");
    const different = await derive("different-runtime-password");
    expect(first.byteLength).toBe(32);
    expect(timingSafeEqual(first, same)).toBe(true);
    expect(timingSafeEqual(first, different)).toBe(false);
  });
});
