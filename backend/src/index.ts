import { handleReset } from "./adapter/inbound/http/password-reset/handle";
import { createReset } from "./di/password-reset";
import { createManagedApps } from "./di/managed-apps";
import { adminApps } from "./adapter/inbound/http/admin-apps";
import { createEmail } from "./di/email";
import { postSendEmail } from "./adapter/inbound/http/account/send-email";
import { postVerifyEmail } from "./adapter/inbound/http/account/verify-email";
import { createAccountLogout } from "./di/account";
import { postAccountLogout } from "./adapter/inbound/http/account/logout";
import { getAccount } from "./adapter/inbound/http/account/get";
import { postProfile } from "./adapter/inbound/http/account/profile";
import { postPassword } from "./adapter/inbound/http/account/password";
import {
  createChangePassword,
  createOpenAccount,
  createUpdateProfile,
} from "./di/account";
import { individualLogout } from "./adapter/inbound/http/oidc/individual-logout";
import { createIndividualLogout } from "./di/individual-logout";
import { createAppAccess } from "./di/app-access";
import { getAccess } from "./adapter/inbound/http/admin-users/get-access";
import { putAccess } from "./adapter/inbound/http/admin-users/put-access";
import {
  stageGeneralLogoutPage,
  confirmGeneralLogoutPage,
} from "./adapter/inbound/http/user-logout/page";
import {
  ADMIN_LOGOUT_IMPLEMENTATION,
  createAdminLogout,
} from "./di/admin-logout";
import { getAdminLogoutPage } from "./adapter/inbound/http/admin-logout/page";
import { postAdminLogout } from "./adapter/inbound/http/admin-logout/post";
import { checkAdminLogout } from "./adapter/inbound/http/admin-logout/status";
import { cancelAdminLogout } from "./adapter/inbound/http/admin-logout/cancel";
import { postGeneralLogout } from "./adapter/inbound/http/user-logout/post";
import { checkGeneralLogout } from "./adapter/inbound/http/user-logout/status";
import { cancelGeneralLogout } from "./adapter/inbound/http/user-logout/cancel";
import { prepareRpLogout } from "./adapter/inbound/http/oidc/logout-requests";
import { checkRpLogout } from "./adapter/inbound/http/oidc/logout-status";
import { completeRpLogout } from "./adapter/inbound/http/oidc/logout-complete";
import {
  OIDC_LOGOUT_IMPLEMENTATION,
  createGeneralLogout,
} from "./di/general-logout";
import { htmlEntry } from "./adapter/inbound/http/html-entry";
import { getGeneralLogin } from "./adapter/inbound/http/user-login/get";
import { createOidcIntrospection } from "./di/oidc-introspection";
import { introspectOidcToken } from "./adapter/inbound/http/oidc/introspect";
import { createOidcUserInfo } from "./di/oidc-userinfo";
import { getOidcUserInfo } from "./adapter/inbound/http/oidc/userinfo";
import { createExchangeOidcCode } from "./di/oidc-token";
import { exchangeOidcCode } from "./adapter/inbound/http/oidc/token";
import {
  createAuthorizeOidc,
  createContinueOidc,
  createPrepareGeneralLogin,
} from "./di/oidc-authorization";
import { authorizeOidc } from "./adapter/inbound/http/oidc/authorize";
import { continueOidc } from "./adapter/inbound/http/oidc/continue";
import { createGeneralLogin } from "./di/general-login";
import { postGeneralLogin } from "./adapter/inbound/http/user-login/post";
import {
  createCheckOidcAvailability,
  createOidcDiscovery,
  createOidcJwks,
  OIDC_IMPLEMENTATION,
} from "./di/oidc-provider";
import { getOidcDiscovery } from "./adapter/inbound/http/oidc/discovery";
import { getOidcJwks } from "./adapter/inbound/http/oidc/jwks";
import { createGeneralUserDelete } from "./di/general-user-delete";
import { deleteAdminUser } from "./adapter/inbound/http/admin-users/delete";
import {
  createGeneralUserGet,
  createGeneralUserEdit,
} from "./di/general-user-edit";
import { getAdminUser } from "./adapter/inbound/http/admin-users/get-user";
import { patchAdminUser } from "./adapter/inbound/http/admin-users/patch";
import { createGeneralUserCreate } from "./di/general-user-create";
import { postAdminUser } from "./adapter/inbound/http/admin-users/post";
import { createGeneralUserList } from "./di/general-user-list";
import { getAdminUsers } from "./adapter/inbound/http/admin-users/get";
import { createPrepareAdminAction } from "./di/admin-action";
import { getAdminActionToken } from "./adapter/inbound/http/admin-action/get";
import { createPrepareAdminLogin } from "./di/prepare-admin-login";
import { createPruneAuthState } from "./di/prune-auth-state";
import { getAdminLogin } from "./adapter/inbound/http/admin-login/get";
import { readPublicOrigin } from "./di/http-settings";
import { readPasswordHashProfile } from "./di/password-settings";
import type { PasswordHashProfile } from "./adapter/outbound/crypto/password-profile";
import { getPublicAsset } from "./adapter/inbound/http/assets/get";
import { Hono } from "hono";
import { createAdminLogin } from "./di/admin-login";
import { postAdminLogin } from "./adapter/inbound/http/admin-login/post";

import { createAdminSessionCheck } from "./di/admin-session";
import { getAdminSession } from "./adapter/inbound/http/admin-session/get";
import { getAdminPage } from "./adapter/inbound/http/admin-page/get";

interface RuntimeEnv extends Omit<
  Env,
  "OPERATING_MODE" | "PASSWORD_HASH_PROFILE" | "PUBLIC_ORIGIN"
> {
  readonly PUBLIC_ORIGIN: string;
  readonly PASSWORD_HASH_PROFILE?: string;
  readonly OPERATING_MODE?: string;
  readonly OIDC_ENABLED?: string;
  readonly OIDC_LOGOUT_ENABLED?: string;
  readonly OIDC_CONFIG?: string;
  readonly EMAIL_FROM?: string;
  readonly RESEND_API_KEY?: string;
  readonly EMAIL_CODE_KEY?: string;
  readonly OIDC_SIGNING_KEYS?: string;
}
const app = new Hono<{
  Bindings: RuntimeEnv;
  Variables: { passwordHashProfile: PasswordHashProfile };
}>();
app.use("*", async (context, next) => {
  await next();
  context.res.headers.set(
    "Cache-Control",
    context.res.status !== 503 &&
      new URL(context.req.url).pathname.startsWith("/assets/")
      ? "no-cache"
      : "no-store",
  );
  context.res.headers.set("X-Content-Type-Options", "nosniff");
});
app.use("*", async (context, next) => {
  const profile = readPasswordHashProfile(context.env.PASSWORD_HASH_PROFILE, {
    kind: "local",
    publicOrigin: context.env.PUBLIC_ORIGIN,
    requestOrigin: new URL(context.req.url).origin,
  });
  if (profile === undefined) {
    return context.json({ error: { code: "AUTH_UNAVAILABLE" } }, 503);
  }
  context.set("passwordHashProfile", profile);
  await next();
});
app.use("*", async (context, next) => {
  const path = new URL(context.req.url).pathname;
  if (
    (path === "/admin" ||
      path === "/admin/login" ||
      path === "/admin/logout" ||
      path.startsWith("/api/admin/")) &&
    readPublicOrigin(context.env.PUBLIC_ORIGIN) === undefined
  ) {
    return context.json({ error: { code: "AUTH_UNAVAILABLE" } }, 503);
  }
  await next();
});
// 一般認証の全入口で実装状態と固定issuer/設定/鍵を確認し、DB処理前に拒否する。
app.use("*", async (context, next) => {
  const url = new URL(context.req.url),
    path = url.pathname;
  if (
    path === "/password-reset" ||
    path.startsWith("/password-reset/") ||
    path === "/account" ||
    path.startsWith("/account/") ||
    path === "/.well-known/openid-configuration" ||
    path === "/login" ||
    path === "/oidc" ||
    path.startsWith("/oidc/") ||
    path === "/api/user" ||
    path.startsWith("/api/user/")
  ) {
    if (
      OIDC_IMPLEMENTATION !== "complete" ||
      context.env.OIDC_ENABLED !== "true"
    ) {
      return path === "/login" && context.req.method === "GET"
        ? htmlEntry({ page: "user-login-unavailable" }, 503)
        : context.json({ error: { code: "AUTH_UNAVAILABLE" } }, 503);
    }
    const availability = await createCheckOidcAvailability(context.env).execute(
      { requestOrigin: url.origin },
    );
    if (availability.kind !== "available") {
      if (path === "/login" && context.req.method === "GET") {
        return htmlEntry({ page: "user-login-unavailable" }, 503);
      }
      return context.json({ error: { code: "AUTH_UNAVAILABLE" } }, 503);
    }
  }
  await next();
});
// ログアウトの公開には明示的な有効化を要求する。
app.use("*", async (context, next) => {
  const path = new URL(context.req.url).pathname;
  if (
    path === "/account/logout" ||
    path === "/account/logout/status" ||
    path === "/oidc/session-logout" ||
    path === "/oidc/session-logout/status" ||
    path === "/oidc/individual-logout" ||
    path === "/oidc/individual-logout/status" ||
    path === "/oidc/logout" ||
    path.startsWith("/oidc/logout/") ||
    path === "/api/user/logout" ||
    path.startsWith("/api/user/logout/")
  ) {
    if (
      OIDC_LOGOUT_IMPLEMENTATION !== "complete" ||
      context.env.OIDC_LOGOUT_ENABLED !== "true"
    ) {
      return context.json({ error: { code: "LOGOUT_UNAVAILABLE" } }, 503);
    }
  }
  await next();
});
app.all("/oidc/session-logout", (c) =>
  individualLogout(
    c.req.raw,
    createIndividualLogout(c.env.DB, c.env, "session"),
    "end",
    "session",
  ),
);
app.all("/oidc/session-logout/status", (c) =>
  individualLogout(
    c.req.raw,
    createIndividualLogout(c.env.DB, c.env, "session"),
    "status",
    "session",
  ),
);
app.all("/oidc/individual-logout", (c) =>
  individualLogout(c.req.raw, createIndividualLogout(c.env.DB, c.env), "end"),
);
app.all("/oidc/individual-logout/status", (c) =>
  individualLogout(
    c.req.raw,
    createIndividualLogout(c.env.DB, c.env),
    "status",
  ),
);
app.all("/oidc/logout", (c) =>
  stageGeneralLogoutPage(
    c.req.raw,
    c.env.PUBLIC_ORIGIN,
    createGeneralLogout(c.env.DB, c.env).stage,
  ),
);
app.all("/oidc/logout/confirm", (c) => {
  const ports = createGeneralLogout(c.env.DB, c.env);
  return confirmGeneralLogoutPage(
    c.req.raw,
    c.env.PUBLIC_ORIGIN,
    ports.consume,
    ports.page,
  );
});
app.all("/api/user/logout", (c) =>
  postGeneralLogout(
    c.req.raw,
    c.env.PUBLIC_ORIGIN,
    createGeneralLogout(c.env.DB, c.env).end,
  ),
);
app.all("/api/user/logout/status", (c) =>
  checkGeneralLogout(
    c.req.raw,
    c.env.PUBLIC_ORIGIN,
    createGeneralLogout(c.env.DB, c.env).check,
  ),
);
app.all("/api/user/logout/cancel", (c) =>
  cancelGeneralLogout(
    c.req.raw,
    c.env.PUBLIC_ORIGIN,
    createGeneralLogout(c.env.DB, c.env).cancel,
  ),
);
app.all("/oidc/logout/requests", (c) =>
  prepareRpLogout(c.req.raw, createGeneralLogout(c.env.DB, c.env).prepareRp),
);
app.all("/oidc/logout/status", (c) =>
  checkRpLogout(c.req.raw, createGeneralLogout(c.env.DB, c.env).checkRp),
);
app.all("/oidc/logout/complete", (c) =>
  completeRpLogout(c.req.raw, createGeneralLogout(c.env.DB, c.env).completeRp),
);
app.use("*", async (context, next) => {
  const path = new URL(context.req.url).pathname;
  if (
    (path === "/admin/logout" ||
      path === "/api/admin/logout" ||
      path.startsWith("/api/admin/logout/")) &&
    ADMIN_LOGOUT_IMPLEMENTATION !== "complete"
  ) {
    return context.json({ error: { code: "LOGOUT_UNAVAILABLE" } }, 503);
  }
  await next();
});
app.all("/admin/logout", (c) =>
  getAdminLogoutPage(
    c.req.raw,
    c.env.PUBLIC_ORIGIN,
    createAdminLogout(c.env.DB).prepare,
  ),
);
app.all("/api/admin/logout", (c) =>
  postAdminLogout(
    c.req.raw,
    c.env.PUBLIC_ORIGIN,
    createAdminLogout(c.env.DB).end,
  ),
);
app.all("/api/admin/logout/status", (c) =>
  checkAdminLogout(
    c.req.raw,
    c.env.PUBLIC_ORIGIN,
    createAdminLogout(c.env.DB).check,
  ),
);
app.all("/api/admin/logout/cancel", (c) =>
  cancelAdminLogout(
    c.req.raw,
    c.env.PUBLIC_ORIGIN,
    createAdminLogout(c.env.DB).cancel,
  ),
);
app.all("/login", (context) =>
  getGeneralLogin(
    context.req.raw,
    context.env.PUBLIC_ORIGIN,
    createPrepareGeneralLogin(context.env.DB, context.env),
  ),
);
app.all("/oidc/introspect", (context) =>
  introspectOidcToken(
    context.req.raw,
    createOidcIntrospection(context.env.DB, context.env),
  ),
);
app.all("/oidc/userinfo", (context) =>
  getOidcUserInfo(
    context.req.raw,
    createOidcUserInfo(context.env.DB, context.env),
  ),
);
app.all("/oidc/token", (context) =>
  exchangeOidcCode(
    context.req.raw,
    createExchangeOidcCode(context.env.DB, context.env),
  ),
);
app.all("/oidc/authorize", (context) =>
  authorizeOidc(
    context.req.raw,
    createAuthorizeOidc(context.env.DB, context.env),
  ),
);
app.all("/oidc/continue", (context) =>
  continueOidc(
    context.req.raw,
    createContinueOidc(context.env.DB, context.env),
  ),
);
app.all("/.well-known/openid-configuration", (context) =>
  getOidcDiscovery(context.req.raw, createOidcDiscovery(context.env)),
);
app.all("/oidc/jwks", (context) =>
  getOidcJwks(context.req.raw, createOidcJwks(context.env)),
);
for (const route of [
  "/password-reset",
  "/password-reset/request",
  "/password-reset/verify",
  "/password-reset/complete",
]) {
  app.all(route, (c) =>
    handleReset(
      c.req.raw,
      c.env.PUBLIC_ORIGIN,
      createReset(c.env, c.get("passwordHashProfile")),
      (delivery) => {
        c.executionCtx.waitUntil(delivery);
      },
    ),
  );
}
app.all("/account", (c) =>
  getAccount(c.req.raw, c.env.PUBLIC_ORIGIN, createOpenAccount(c.env.DB)),
);
app.all("/account/email", (c) =>
  getAccount(c.req.raw, c.env.PUBLIC_ORIGIN, createOpenAccount(c.env.DB)),
);
app.all("/account/email/send", (c) =>
  postSendEmail(
    c.req.raw,
    c.env.PUBLIC_ORIGIN,
    createEmail(c.env, c.get("passwordHashProfile"))?.send,
  ),
);
app.all("/account/email/verify", (c) =>
  postVerifyEmail(
    c.req.raw,
    c.env.PUBLIC_ORIGIN,
    createEmail(c.env, c.get("passwordHashProfile"))?.verify,
  ),
);
app.all("/account/profile", (c) =>
  c.req.method === "GET"
    ? getAccount(c.req.raw, c.env.PUBLIC_ORIGIN, createOpenAccount(c.env.DB))
    : postProfile(
        c.req.raw,
        c.env.PUBLIC_ORIGIN,
        createUpdateProfile(c.env.DB),
      ),
);
app.all("/account/security", (c) =>
  getAccount(c.req.raw, c.env.PUBLIC_ORIGIN, createOpenAccount(c.env.DB)),
);
app.all("/account/security/password", (c) =>
  getAccount(c.req.raw, c.env.PUBLIC_ORIGIN, createOpenAccount(c.env.DB)),
);
app.all("/account/password", (c) =>
  postPassword(
    c.req.raw,
    c.env.PUBLIC_ORIGIN,
    createChangePassword(c.env.DB, c.get("passwordHashProfile")),
  ),
);
app.all("/account/logout", (c) =>
  postAccountLogout(
    c.req.raw,
    c.env.PUBLIC_ORIGIN,
    createAccountLogout(c.env.DB, "end"),
  ),
);
app.all("/account/logout/status", (c) =>
  postAccountLogout(
    c.req.raw,
    c.env.PUBLIC_ORIGIN,
    createAccountLogout(c.env.DB, "status"),
  ),
);
app.all("/account/login", (c) =>
  postGeneralLogin(
    c.req.raw,
    c.env.PUBLIC_ORIGIN,
    createGeneralLogin(c.env.DB, c.get("passwordHashProfile")),
    "account",
  ),
);
app.all("/api/user/login", (context) =>
  postGeneralLogin(
    context.req.raw,
    context.env.PUBLIC_ORIGIN,
    createGeneralLogin(context.env.DB, context.get("passwordHashProfile")),
  ),
);
app.all("/admin/login", async (context) => {
  if (context.req.method !== "GET") {
    context.header("Allow", "GET");
    return context.text("Method Not Allowed", 405);
  }
  return getAdminLogin(
    context.req.raw,
    context.env.PUBLIC_ORIGIN,
    createPrepareAdminLogin(context.env.DB),
  );
});
app.all("/api/admin/login", async (context) => {
  if (context.req.method !== "POST") {
    context.header("Allow", "POST");
    return context.json({ error: { code: "METHOD_NOT_ALLOWED" } }, 405);
  }
  return postAdminLogin(
    context.req.raw,
    context.env.PUBLIC_ORIGIN,
    createAdminLogin(context.env.DB, context.get("passwordHashProfile")),
  );
});
for (const route of [
  "/api/admin/apps",
  "/api/admin/apps/:id",
  "/api/admin/app-action",
]) {
  app.all(route, async (c) => {
    const {
      DB,
      PUBLIC_ORIGIN,
      OIDC_ENABLED,
      OIDC_CONFIG,
      OIDC_LOGOUT_ENABLED,
    } = c.env;
    if (OIDC_ENABLED !== "true" || OIDC_CONFIG !== "D1") {
      return c.json({ error: { code: "REGISTRY_UNAVAILABLE" } }, 503);
    }
    const token = c.req.path === "/api/admin/app-action";
    const method = token ? (c.req.query("method") ?? "") : c.req.method;
    const id = (token ? c.req.query("clientId") : c.req.param("id")) ?? "";
    if (
      (token && c.req.method !== "GET") ||
      !(id ? ["PATCH", "DELETE"] : token ? ["POST"] : ["GET", "POST"]).includes(
        method,
      ) ||
      !/^[A-Za-z0-9_-]{0,64}$/u.test(id)
    ) {
      return c.json({ error: { code: "METHOD_NOT_ALLOWED" } }, 405);
    }
    const service = createManagedApps(
      DB,
      PUBLIC_ORIGIN,
      OIDC_LOGOUT_ENABLED === "true",
      method,
      id,
    );
    return token
      ? getAdminActionToken(c.req.raw, PUBLIC_ORIGIN, service.prepare)
      : adminApps(c.req.raw, PUBLIC_ORIGIN, id, service.manage);
  });
}
app.all("/api/admin/users", async (context) => {
  if (context.req.method === "POST") {
    return postAdminUser(
      context.req.raw,
      context.env.PUBLIC_ORIGIN,
      createGeneralUserCreate(
        context.env.DB,
        context.get("passwordHashProfile"),
      ),
    );
  }
  if (context.req.method !== "GET") {
    context.header("Allow", "GET, POST");
    return context.json({ error: { code: "METHOD_NOT_ALLOWED" } }, 405);
  }
  return getAdminUsers(
    context.req.raw,
    context.env.PUBLIC_ORIGIN,
    createGeneralUserList(context.env.DB),
  );
});
app.all("/api/admin/users/:id/access", async (context) => {
  const { get, put } = createAppAccess(context.env.DB, context.env);
  const id = context.req.param("id");
  if (context.req.method === "GET") {
    return getAccess(context.req.raw, context.env.PUBLIC_ORIGIN, id, get);
  }
  if (context.req.method === "PUT") {
    return putAccess(context.req.raw, context.env.PUBLIC_ORIGIN, id, put);
  }
  context.header("Allow", "GET, PUT");
  return context.json({ error: { code: "METHOD_NOT_ALLOWED" } }, 405);
});
app.all("/api/admin/users/:id", async (context) => {
  const id = context.req.param("id");
  if (context.req.method === "GET") {
    return getAdminUser(
      context.req.raw,
      context.env.PUBLIC_ORIGIN,
      id,
      createGeneralUserGet(context.env.DB),
    );
  }
  if (context.req.method === "PATCH") {
    return patchAdminUser(
      context.req.raw,
      context.env.PUBLIC_ORIGIN,
      id,
      createGeneralUserEdit(context.env.DB),
    );
  }
  if (context.req.method === "DELETE") {
    return deleteAdminUser(
      context.req.raw,
      context.env.PUBLIC_ORIGIN,
      id,
      createGeneralUserDelete(context.env.DB),
    );
  }
  context.header("Allow", "GET, PATCH, DELETE");
  return context.json({ error: { code: "METHOD_NOT_ALLOWED" } }, 405);
});
app.all("/api/admin/action-token", async (context) => {
  if (context.req.method !== "GET") {
    context.header("Allow", "GET");
    return context.json({ error: { code: "METHOD_NOT_ALLOWED" } }, 405);
  }
  return getAdminActionToken(
    context.req.raw,
    context.env.PUBLIC_ORIGIN,
    createPrepareAdminAction(context.env.DB),
  );
});
app.all("/api/admin/session", async (context) => {
  if (context.req.method !== "GET") {
    context.header("Allow", "GET");
    return context.json({ error: { code: "METHOD_NOT_ALLOWED" } }, 405);
  }
  return getAdminSession(
    context.req.raw,
    context.env.PUBLIC_ORIGIN,
    createAdminSessionCheck(context.env.DB),
  );
});
app.all("/admin", async (context) => {
  if (context.req.method !== "GET") {
    context.header("Allow", "GET");
    return context.text("Method Not Allowed", 405);
  }
  return getAdminPage(
    context.req.raw,
    context.env.PUBLIC_ORIGIN,
    createAdminSessionCheck(context.env.DB),
  );
});
app.all("/assets/*", async (context) => {
  if (context.req.method !== "GET") {
    context.header("Allow", "GET");
    return context.text("Method Not Allowed", 405);
  }
  return getPublicAsset(context.req.raw, context.env.ASSETS);
});
app.onError(() =>
  Response.json(
    { error: { code: "AUTH_UNAVAILABLE" } },
    {
      status: 503,
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    },
  ),
);
app.notFound((context) => context.text("Not Found", 404));
export default {
  async fetch(
    request: Request,
    env: RuntimeEnv,
    context?: ExecutionContext,
  ): Promise<Response> {
    if (env.OPERATING_MODE !== "normal") {
      return Response.json(
        { error: { code: "AUTH_UNAVAILABLE" } },
        {
          status: 503,
          headers: {
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          },
        },
      );
    }
    return app.fetch(request, env, context);
  },
  async scheduled(_event: ScheduledController, env: RuntimeEnv): Promise<void> {
    if (
      env.OPERATING_MODE !== "normal" ||
      readPasswordHashProfile(env.PASSWORD_HASH_PROFILE, {
        kind: "local",
        publicOrigin: env.PUBLIC_ORIGIN,
      }) === undefined
    ) {
      return;
    }
    const result = await createPruneAuthState(env.DB).execute();
    if (result.kind === "unavailable") {
      throw new Error("Authentication state cleanup unavailable");
    }
  },
};
