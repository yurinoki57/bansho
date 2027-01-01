import { expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { setup, origin, required } from "./multi-rp-fixture";
type Setup = Awaited<ReturnType<typeof setup>>;
async function fixture(): Promise<
  Pick<Setup, "bindings" | "a" | "b" | "send"> & {
    get: (cookie?: string) => Promise<Response>;
    login: (
      data?: unknown,
      from?: string,
      path?: string,
      proof?: string,
    ) => Promise<Response>;
    input: {
      requestId: string;
      csrfToken: string;
      userId: string;
      password: string;
    };
    cookie: string;
  }
> {
  const { send, a, b, bindings } = await setup();
  const get = (cookie = ""): Promise<Response> =>
    send("/account", { headers: { cookie } });
  const initial = await get();
  expect(initial.status).toBe(200);
  const html = await initial.text();
  const cookie = required(initial.headers.get("Set-Cookie")?.split(";")[0]);
  const input = {
    requestId: required(/data-request-id="([^"]+)"/u.exec(html)?.[1]),
    csrfToken: required(/data-csrf-token="([^"]+)"/u.exec(html)?.[1]),
    userId: a.rp.clientId,
    password: "fictional-user-flow-password",
  };
  const login = (
    data: unknown = input,
    from = origin,
    path = "/account/login",
    proof = cookie,
  ): Promise<Response> =>
    send(path, {
      method: "POST",
      headers: {
        Origin: from,
        Cookie: proof,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(data),
    });
  return { a, b, bindings, send, get, login, input, cookie };
}
it("binds direct login to this browser, issues a shared login once and never starts OIDC", async () => {
  const { a, b, get, login, input, cookie } = await fixture();
  expect((await login(input, "https://other.example.test")).status).toBe(403);
  expect((await login({ ...input, csrfToken: input.requestId })).status).toBe(
    403,
  );
  expect(
    (
      await login(
        input,
        origin,
        "/api/user/login",
        cookie.replace("account_login", "user_prelogin"),
      )
    ).status,
  ).toBe(403);
  expect(
    (await login({ ...input, password: "a-wrong-credential" })).status,
  ).toBe(401);
  const result = await login();
  expect(await result.json()).toEqual({ next: "/account" });
  const session = required(result.headers.get("Set-Cookie")?.split(";")[0]);
  expect((await login()).status).toBe(403);
  const page = await get(session);
  expect(page.headers.get("Cache-Control")).toBe("no-store");
  const html = await page.text();
  expect(html).toContain('data-page="account"');
  expect(html).toContain(a.rp.clientId);
  expect(html).not.toContain(b.rp.clientId);
  expect(
    await env.DB.prepare(
      "SELECT count(*) FROM oidc_authorization_request",
    ).first("count(*)"),
  ).toBe(0);
  expect(
    await (await get(session.replace("user_session", "admin_session"))).text(),
  ).toContain('data-page="account-login"');
  expect((await get(session + "; " + session)).status).toBe(400);
  await env.DB.prepare(
    "UPDATE general_user SET suspended=1 WHERE internal_id=?",
  )
    .bind(a.id)
    .run();
  expect(await (await get(session)).text()).not.toContain(a.rp.clientId);
});
it("shares the failure limit and rejects expired requests", async () => {
  const { login, input } = await fixture();
  for (let i = 1; i <= 5; i++) {
    expect(
      (await login({ ...input, password: "fictional-invalid-password" }))
        .status,
    ).toBe(i === 5 ? 429 : 401);
  }
  expect((await login()).status).toBe(429);
  await env.DB.prepare(
    "UPDATE general_login_request SET created_at_ms=0,expires_at_ms=600000",
  ).run();
  expect((await login()).status).toBe(403);
});
it("edits only this profile once, rejects an old form, and never accepts a target ID", async () => {
  const { a, b, send, login } = await fixture();
  const cookie = required(
    (await login()).headers.get("Set-Cookie")?.split(";")[0],
  );
  const html = await (
    await send("/account/profile", { headers: { cookie } })
  ).text();
  const input = {
    version: 1,
    displayName: "  新しい名前  ",
    csrfToken: required(/data-csrf-token="([^"]+)"/u.exec(html)?.[1]),
  };
  const post = (value: unknown): Promise<Response> =>
    send("/account/profile", {
      method: "POST",
      headers: {
        Origin: origin,
        Cookie: cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(value),
    });
  expect((await post({ ...input, userId: b.rp.clientId })).status).toBe(400);
  expect((await post({ ...input, displayName: "  " })).status).toBe(400);
  expect((await post({ ...input, csrfToken: "x" })).status).toBe(403);
  expect(await (await post(input)).json()).toEqual({
    displayName: "新しい名前",
  });
  expect((await post(input)).status).toBe(409);
  expect(
    await env.DB.prepare(
      "SELECT display_name FROM general_user WHERE internal_id=?",
    )
      .bind(a.id)
      .first("display_name"),
  ).toBe("新しい名前");
  expect(
    await env.DB.prepare(
      "SELECT display_name FROM general_user WHERE internal_id=?",
    )
      .bind(b.id)
      .first("display_name"),
  ).toBe(b.rp.displayName);
  await env.DB.prepare("DELETE FROM browser_login").run();
  expect((await post(input)).status).toBe(401);
});

it("keeps other users signed in but revokes every browser of the password owner", async () => {
  const { a, b, login, send, input, get } = await fixture();
  const first = required(
    (await login()).headers.get("Set-Cookie")?.split(";")[0],
  );
  async function direct(userId: string, password: string): Promise<Response> {
    const view = await get(),
      html = await view.text();
    return login(
      {
        userId,
        password,
        requestId: required(/data-request-id="([^"]+)"/u.exec(html)?.[1]),
        csrfToken: required(/data-csrf-token="([^"]+)"/u.exec(html)?.[1]),
      },
      origin,
      "/account/login",
      required(view.headers.get("Set-Cookie")?.split(";")[0]),
    );
  }
  const second = required(
    (await direct(a.rp.clientId, input.password)).headers
      .get("Set-Cookie")
      ?.split(";")[0],
  );
  const other = required(
    (await direct(b.rp.clientId, input.password)).headers
      .get("Set-Cookie")
      ?.split(";")[0],
  );
  const form = await (
    await send("/account/security/password", { headers: { cookie: first } })
  ).text();
  const csrfToken = required(/data-csrf-token="([^"]+)"/u.exec(form)?.[1]);
  const newPassword = "fictional-new-passphrase";
  const change = (currentPassword: string): Promise<Response> =>
    send("/account/password", {
      method: "POST",
      headers: {
        cookie: first,
        Origin: origin,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        currentPassword,
        newPassword,
        version: 1,
        csrfToken,
      }),
    });
  expect((await change("fictional-invalid-pass")).status).toBe(401);
  expect(await (await get(first)).text()).toContain('data-page="account"');
  expect(await (await change(input.password)).json()).toEqual({
    kind: "changed",
  });
  for (const cookie of [first, second]) {
    expect(await (await get(cookie)).text()).toContain(
      'data-page="account-login"',
    );
  }
  expect(await (await get(other)).text()).toContain('data-page="account"');
  expect((await direct(a.rp.clientId, input.password)).status).toBe(401);
  expect((await direct(a.rp.clientId, newPassword)).status).toBe(200);
});

import { CryptoAuthTokens } from "../src/adapter/outbound/crypto/auth-tokens";
import { z } from "zod";
import logoutSchema from "../migrations/0018_individual_logout.sql?raw";
it("logs out two relying parties in this browser only and checks the receipt without repeating the action", async () => {
  const { a, b, authorize, start, exchange, inspect, send } = await setup();
  for (const sql of logoutSchema.split(";").filter((x) => x.trim())) {
    await env.DB.prepare(sql).run();
  }
  const first = await authorize(a),
    independent = await authorize(a);
  const callback = new URL(
    required((await start(b, first.session)).headers.get("Location")),
  );
  const second = {
    actor: b,
    code: required(callback.searchParams.get("code")),
    session: first.session,
  };
  const tokens = z.object({ access_token: z.string() });
  const left = tokens.parse(
    await (await exchange(first, a)).json(),
  ).access_token;
  const right = tokens.parse(
    await (await exchange(second, b)).json(),
  ).access_token;
  const other = tokens.parse(
    await (await exchange(independent, a)).json(),
  ).access_token;
  const html = await (
    await send("/account", { headers: { cookie: first.session } })
  ).text();
  const operationId = required(/data-operation-id="([^"]+)"/u.exec(html)?.[1]),
    csrfToken = required(/data-logout-token="([^"]+)"/u.exec(html)?.[1]);
  const adminId = crypto.randomUUID(),
    admin = new CryptoAuthTokens().create(),
    now = Date.now() - 1000;
  await env.DB.prepare(
    "INSERT INTO admin_account VALUES (1, ?, 'fixture-admin', '{}', ?, 0)",
  )
    .bind(adminId, crypto.randomUUID())
    .run();
  await env.DB.prepare("INSERT INTO admin_session VALUES(?,?,?,?,?)")
    .bind(admin.hash, adminId, now, now + 43200000, now)
    .run();
  const post = (
    path: string,
    cookie = first.session + "; __Host-bansho_admin_session=" + admin.value,
  ): Promise<Response> =>
    send("/account/logout" + path, {
      method: "POST",
      headers: {
        Origin: origin,
        Cookie: cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ operationId, csrfToken }),
    });
  expect(await (await post("/status")).json()).toEqual({ kind: "unknown" });
  expect((await post("", independent.session)).status).toBe(403);
  expect(await (await inspect(a, left)).json()).toMatchObject({ active: true });
  expect(await (await inspect(b, right)).json()).toMatchObject({
    active: true,
  });
  expect(await (await post("")).json()).toEqual({ kind: "ended" });
  expect(await (await post("/status")).json()).toEqual({ kind: "ended" });
  expect(await (await post("")).json()).toEqual({ kind: "ended" });
  expect(await (await inspect(a, left)).json()).toEqual({ active: false });
  expect(await (await inspect(b, right)).json()).toEqual({ active: false });
  expect(await (await inspect(a, other)).json()).toMatchObject({
    active: true,
  });
  expect(
    await env.DB.prepare(
      "SELECT admin_id FROM admin_session WHERE token_hash=?",
    )
      .bind(admin.hash)
      .first("admin_id"),
  ).toBe(adminId);
  expect((await start(b, first.session)).headers.get("Location")).toMatch(
    /^\/login\?request=/u,
  );
});

async function emailAccount(): Promise<{
  request: (password?: string, csrfToken?: string) => Promise<Response>;
  confirm: (id: string, code: string) => Promise<Response>;
  configure: () => void;
  identify: () => Promise<string>;
  page: () => Promise<string>;
  address: string;
}> {
  const { login, send, input, bindings } = await fixture();
  const cookie = required(
    (await login()).headers.get("Set-Cookie")?.split(";")[0],
  );
  const page = async (): Promise<string> =>
    (await send("/account/email", { headers: { cookie } })).text();
  const html = await page();
  const proof = {
    version: Number(required(/data-version="([^"]+)"/u.exec(html)?.[1])),
    csrfToken: required(/data-csrf-token="([^"]+)"/u.exec(html)?.[1]),
  };
  const address = "inbox@example.test";
  const request = (
    password = input.password,
    csrfToken = proof.csrfToken,
  ): Promise<Response> =>
    login(
      { ...proof, csrfToken, address, currentPassword: password },
      origin,
      "/account/email/send",
      cookie,
    );
  const confirm = (requestId: string, code: string): Promise<Response> =>
    login(
      { ...proof, requestId, code },
      origin,
      "/account/email/verify",
      cookie,
    );
  const configure = (): void => {
    Object.assign(bindings, {
      EMAIL_FROM: "sender@example.test",
      RESEND_API_KEY: "re_" + crypto.randomUUID(),
      EMAIL_CODE_KEY: crypto.randomUUID().replaceAll("-", "").repeat(2),
    });
  };
  const identify = async (): Promise<string> =>
    required(/data-email-request="([^"]+)"/u.exec(await page())?.[1]);
  return { request, confirm, configure, identify, page, address };
}
it("requires password, CSRF and the latest one-time email code, even across concurrent submissions", async () => {
  const { request, confirm, configure, identify, page, address } =
    await emailAccount();
  expect((await request()).status).toBe(503);
  configure();
  let code = "";
  const mail = vi.spyOn(globalThis, "fetch").mockImplementation((url, init) => {
    expect(url).toBe("https://api.resend.com/emails");
    code = required(
      /確認コードは ([0-9]{8})/u.exec(
        typeof init?.body === "string" ? init.body : "",
      )?.[1],
    );
    return Promise.resolve(Response.json({ id: crypto.randomUUID() }));
  });
  try {
    expect((await request(undefined, "invalid")).status).toBe(403);
    expect((await request("invalid-password-here")).status).toBe(401);
    expect(mail).not.toHaveBeenCalled();
    expect((await request()).status).toBe(200);
    const first = await identify(),
      old = code;
    expect((await request()).status).toBe(429);
    await env.DB.prepare(
      "UPDATE email_dispatch SET sent_ms=sent_ms-61000",
    ).run();
    expect((await request()).status).toBe(200);
    const id = await identify();
    expect((await confirm(first, old)).status).toBe(410);
    expect(
      (await confirm(id, code === "00000000" ? "11111111" : "00000000")).status,
    ).toBe(400);
    expect(
      await env.DB.prepare("SELECT * FROM verified_email").first(),
    ).toBeNull();
    const results = await Promise.all([confirm(id, code), confirm(id, code)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 410]);
    expect((await confirm(id, code)).status).toBe(410);
    expect(await page()).toContain('data-email="' + address + '"');
    expect((await request()).status).toBe(409);
    expect(mail).toHaveBeenCalledTimes(2);
  } finally {
    mail.mockRestore();
  }
});
it("rejects expired and exhausted challenges and preserves pending state on ambiguous delivery only", async () => {
  const { request, confirm, configure, identify } = await emailAccount();
  configure();
  const mail = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(Response.json({ id: crypto.randomUUID() }));
  try {
    expect((await request()).status).toBe(502);
    expect(
      await env.DB.prepare("SELECT * FROM pending_email").first(),
    ).toBeNull();
    await env.DB.prepare(
      "UPDATE email_dispatch SET sent_ms=sent_ms-61000",
    ).run();
    expect((await request()).status).toBe(503);
    const old = await identify();
    await env.DB.prepare("UPDATE pending_email SET expires_ms=0").run();
    expect((await confirm(old, "12345678")).status).toBe(410);
    await env.DB.prepare(
      "UPDATE email_dispatch SET sent_ms=sent_ms-61000",
    ).run();
    expect((await request()).status).toBe(200);
    const id = await identify();
    await env.DB.prepare("UPDATE pending_email SET proof='invalid'").run();
    for (let i = 1; i <= 5; i++) {
      expect((await confirm(id, "12345678")).status).toBe(i === 5 ? 410 : 400);
    }
    expect(
      await env.DB.prepare("SELECT * FROM verified_email").first(),
    ).toBeNull();
  } finally {
    mail.mockRestore();
  }
});
