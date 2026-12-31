import { expect, it } from "vitest";
import { exports } from "cloudflare:workers";

it("preserves static asset revalidation so a second page load can use its cached JS and CSS", async () => {
  for (const path of ["/assets/admin.js", "/assets/admin.css"]) {
    const url = "https://localhost:8787" + path;
    const fresh = await exports.default.fetch(url);
    expect(fresh.status).toBe(200);
    const etag = fresh.headers.get("ETag");
    expect(etag).not.toBeNull();
    if (etag === null) {
      throw new Error("Asset validator unavailable");
    }
    const unchanged = await exports.default.fetch(url, {
      headers: { "If-None-Match": etag },
    });
    expect(unchanged.status).toBe(304);
    expect(await unchanged.text()).toBe("");
    expect(unchanged.headers.get("ETag")).toBe(etag);
    expect(unchanged.headers.get("Cache-Control")).toBe("no-cache");
    expect(unchanged.headers.get("X-Content-Type-Options")).toBe("nosniff");
  }
});
