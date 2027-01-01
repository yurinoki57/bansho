import {
  createExecutionContext,
  waitOnExecutionContext,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it, vi, afterEach } from "vitest";
import { setup, origin, required } from "./multi-rp-fixture";
afterEach(() => {
  vi.restoreAllMocks();
});
const replacement = "fictional-replacement-password";
type Session = { cookie: string; csrfToken: string };
type Page = Session & { html: string };
type Fixture = {
  open: (path?: string) => Promise<Page>;
  start: (session: Session, userId?: string) => Promise<Session>;
  verify: (session: Session) => Promise<Session>;
  finish: (session: Session, password?: string) => Promise<unknown>;
  post: (
    session: Session,
    action: string,
    data: object,
    from?: string,
  ) => Promise<Response>;
  mail: unknown;
  login: (password: string) => Promise<Response>;
  getCookie: (r: Response) => string;
  code: () => string;
} & Pick<Awaited<ReturnType<typeof setup>>, "a" | "b">;
async function fixture(): Promise<Fixture> {
  const { a, b, bindings, send } = await setup();
  Object.assign(bindings, {
    EMAIL_FROM: "sender@example.test",
    RESEND_API_KEY: "re_" + crypto.randomUUID(),
    EMAIL_CODE_KEY: crypto.randomUUID().replaceAll("-", "").repeat(2),
  });
  await env.DB.prepare(
    "INSERT INTO verified_email VALUES (?,'inbox@example.test',123)",
  )
    .bind(a.id)
    .run();
  let code = "";
  const mail = vi.spyOn(globalThis, "fetch").mockImplementation((url, init) => {
    const request = new Request(url, init);
    expect(request.redirect).toBe("manual");
    expect(request.url).toBe("https://api.resend.com/emails");
    const body = typeof init?.body === "string" ? init.body : "";
    expect(body).toContain("inbox@example.test");
    expect(body).toContain("番所のパスワード再設定");
    expect(body).toContain("10分以内");
    code = required(/確認コードは ([0-9]{8})/u.exec(body)?.[1]);
    return Promise.resolve(Response.json({ id: crypto.randomUUID() }));
  });
  const getCookie = (r: Response): string =>
    required(r.headers.get("Set-Cookie")?.split(";")[0]);
  async function open(path = "/password-reset"): Promise<Page> {
    const r = await send(path),
      html = await r.text();
    expect(r.headers.get("Cache-Control")).toBe("no-store");
    return {
      cookie: getCookie(r),
      csrfToken: required(/data-csrf-token="([^"]+)"/u.exec(html)?.[1]),
      html,
    };
  }

  async function post(
    session: Session,
    action: string,
    data: object,
    from: string = origin,
  ): Promise<Response> {
    const ctx = createExecutionContext();
    const r = await send(
      "/password-reset/" + action,
      {
        method: "POST",
        headers: {
          Origin: from,
          Cookie: session.cookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ...data, csrfToken: session.csrfToken }),
      },
      ctx,
    );
    await waitOnExecutionContext(ctx);
    return r;
  }
  async function advance(
    session: Session,
    action: string,
    data: object,
    kind: string,
  ): Promise<Session> {
    const r = await post(session, action, data);
    expect(r.status).toBe(200);
    const result = await r.text();
    expect(JSON.parse(result)).toEqual({
      kind,
      csrfToken: required(/"csrfToken":"([^"]+)"/u.exec(result)?.[1]),
    });
    expect(r.headers.get("Set-Cookie")).toContain(
      "HttpOnly; Secure; SameSite=Strict",
    );
    return {
      cookie: getCookie(r),
      csrfToken: required(/"csrfToken":"([^"]+)"/u.exec(result)?.[1]),
    };
  }
  async function login(password: string): Promise<Response> {
    const session = await open("/account");
    return send("/account/login", {
      method: "POST",
      headers: {
        Origin: origin,
        Cookie: session.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        userId: a.rp.clientId,
        password,
        csrfToken: session.csrfToken,
        requestId: required(
          /data-request-id="([^"]+)"/u.exec(session.html)?.[1],
        ),
      }),
    });
  }
  const start = (session: Session, userId = a.rp.clientId): Promise<Session> =>
    advance(session, "request", { userId }, "pending");
  const verify = (session: Session): Promise<Session> =>
    advance(session, "verify", { code }, "verified");
  const finish = (session: Session, password = replacement): Promise<unknown> =>
    post(session, "complete", { password }).then((r) => r.json());
  return {
    open,
    start,
    verify,
    finish,
    post,
    mail,
    login,
    getCookie,
    code: (): string => code,
    a,
    b,
  };
}
it("changes only once after code exchange, revokes sessions and permits a fresh login", async () => {
  const f = await fixture(),
    old = "fictional-user-flow-password";
  const first = f.getCookie(await f.login(old)),
    second = f.getCookie(await f.login(old));
  const s = await f.open(),
    pending = await f.start(s);
  expect(f.code()).toMatch(/^\d{8}$/u);
  expect(await f.finish(pending)).toEqual({ kind: "expired" });
  expect((await f.post(s, "verify", { code: f.code() })).status).toBe(200);
  const grant = await f.verify(pending);
  expect(
    await (await f.post(pending, "verify", { code: f.code() })).json(),
  ).toEqual({ kind: "expired" });
  expect(await f.finish(grant, old)).toEqual({ kind: "same" });
  expect(await f.finish(grant, "short")).toEqual({ kind: "invalid" });
  expect(await Promise.all([f.finish(grant), f.finish(grant)])).toEqual(
    expect.arrayContaining([{ kind: "done" }, { kind: "expired" }]),
  );
  expect(await f.finish(grant)).toEqual({ kind: "expired" });
  expect(first).not.toBe(second);
  expect(
    await env.DB.prepare(
      "SELECT count(*) FROM browser_login WHERE general_user_id=?",
    )
      .bind(f.a.id)
      .first("count(*)"),
  ).toBe(0);
  expect((await f.login(old)).status).toBe(401);
  expect((await f.login(replacement)).status).toBe(200);
});
it("does not disclose missing, unverified, throttled or suspended accounts and checks CSRF", async () => {
  const f = await fixture(),
    s = await f.open();
  expect(
    (
      await f.post(
        s,
        "request",
        { userId: "test" },
        "https://other.example.test",
      )
    ).status,
  ).toBe(403);
  expect(
    (await f.post({ ...s, csrfToken: "bad" }, "request", { userId: "test" }))
      .status,
  ).toBe(403);
  expect(
    (
      await f.post(s, "request", {
        userId: "test",
        address: "inject@example.test",
      })
    ).status,
  ).toBe(400);
  await f.start(s, "missing");
  await f.start(await f.open(), f.b.rp.clientId);
  expect(f.mail).not.toHaveBeenCalled();
  const a = await f.start(await f.open());
  await f.start(await f.open());
  expect(f.mail).toHaveBeenCalledTimes(1);
  await env.DB.prepare(
    "UPDATE general_user SET suspended=1 WHERE internal_id=?",
  )
    .bind(f.a.id)
    .run();
  await f.start(await f.open());
  expect(f.mail).toHaveBeenCalledTimes(1);
  expect(await (await f.post(a, "verify", { code: f.code() })).json()).toEqual({
    kind: "wrong",
  });
});
it("retires the previous request on resend and ends on the fifth mistake", async () => {
  const f = await fixture(),
    old = await f.start(await f.open());
  await env.DB.prepare("UPDATE password_reset SET sent_ms=sent_ms-60000").run();
  const s = await f.start(old);
  expect(f.mail).toHaveBeenCalledTimes(2);
  expect(
    await (await f.post(old, "verify", { code: f.code() })).json(),
  ).toEqual({ kind: "expired" });
  for (let i = 1; i <= 5; i++) {
    expect(
      await (
        await f.post(s, "verify", {
          code: f.code() === "11111111" ? "00000000" : "11111111",
        })
      ).json(),
    ).toEqual({ kind: i === 5 ? "expired" : "wrong" });
  }
  expect(await (await f.post(s, "verify", { code: f.code() })).json()).toEqual({
    kind: "expired",
  });
});
it.each(["pending", "verified", "version"])(
  "rejects a stale %s",
  async (phase) => {
    const f = await fixture(),
      s = await f.start(await f.open()),
      active = phase === "pending" ? s : await f.verify(s);
    await env.DB.prepare(
      phase === "version"
        ? "UPDATE general_user SET version=version+1"
        : "UPDATE password_reset SET expires_ms=unixepoch()*1000",
    ).run();
    expect(
      phase === "pending"
        ? await (await f.post(active, "verify", { code: f.code() })).json()
        : await f.finish(active),
    ).toEqual({ kind: "expired" });
  },
);

it("rolls back password and grant when session revocation fails", async () => {
  const f = await fixture();
  await f.login("fictional-user-flow-password");
  const grant = await f.verify(await f.start(await f.open()));
  await env.DB.prepare(
    "CREATE TRIGGER retain_session BEFORE DELETE ON browser_login BEGIN SELECT RAISE(IGNORE); END",
  ).run();
  try {
    expect(
      (await f.post(grant, "complete", { password: replacement })).status,
    ).toBe(503);
    expect(
      await env.DB.prepare("SELECT count(*) FROM browser_login").first(
        "count(*)",
      ),
    ).toBe(1);
  } finally {
    await env.DB.prepare("DROP TRIGGER retain_session").run();
  }
  expect(await f.finish(grant)).toEqual({ kind: "done" });
});
it("preserves the first browser's code when another browser hits the quota", async () => {
  const f = await fixture(),
    first = await f.start(await f.open()),
    other = await f.start(await f.open());
  expect(
    (
      await f.post({ ...other, csrfToken: first.csrfToken }, "verify", {
        code: f.code(),
      })
    ).status,
  ).toBe(403);
  expect(
    await (await f.post(other, "verify", { code: f.code() })).json(),
  ).toEqual({ kind: "wrong" });
  const grant = await f.verify(first);
  await env.DB.prepare("DELETE FROM verified_email").run();
  expect(await f.finish(grant)).toEqual({ kind: "expired" });
});
it("caps requests per source even for arbitrary names", async () => {
  const f = await fixture();
  for (let i = 0; i < 30; i++) {
    await f.start(await f.open(), "absent" + String(i));
  }
  await f.start(await f.open());
  expect(f.mail).not.toHaveBeenCalled();
  expect(
    await env.DB.prepare("SELECT count(*) FROM password_reset").first(
      "count(*)",
    ),
  ).toBe(30);
});
