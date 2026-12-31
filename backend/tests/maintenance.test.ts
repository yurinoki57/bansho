import { expect, it } from "vitest";
import { env } from "cloudflare:workers";
import worker from "../src/index";

it.each(["maintenance", "unknown", undefined])(
  "blocks HTTP and scheduled database access for mode %s",
  async (mode) => {
    let databaseTouched = false;
    let assetsTouched = false;
    const { OPERATING_MODE: localMode, ...bindings } = env;
    expect(localMode).toBe("normal");
    const runtime = {
      ...bindings,
      ...(mode === undefined ? {} : { OPERATING_MODE: mode }),
      DB: new Proxy(env.DB, {
        get(): never {
          databaseTouched = true;
          throw new Error("Database must remain untouched");
        },
      }),
      ASSETS: new Proxy(env.ASSETS, {
        get(): never {
          assetsTouched = true;
          throw new Error("Assets must remain untouched");
        },
      }),
    };
    for (const path of [
      "/admin",
      "/admin/login",
      "/api/admin/login",
      "/assets/admin.js",
    ]) {
      const response = await worker.fetch(
        new Request("https://localhost:8787" + path),
        runtime,
      );
      expect(response.status).toBe(503);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(response.headers.get("Set-Cookie")).toBeNull();
    }
    await worker.scheduled(
      { cron: "0 3 * * *", scheduledTime: 0, noRetry(): void {} },
      runtime,
    );
    expect(databaseTouched).toBe(false);
    expect(assetsTouched).toBe(false);
  },
);
