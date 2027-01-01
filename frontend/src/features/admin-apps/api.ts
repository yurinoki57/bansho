import { limits, samePolicy } from "./policy";
import { z } from "zod";
import type { Snapshot, Edit, Issue, Outcome } from "./types";
const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/u);
const url = z.url({ protocol: /^https$/u });
const app = z
  .strictObject({
    browserContinuation: z.boolean().optional(),
    sessionPolicy: z
      .strictObject({
        idleSeconds: z.int().min(1).max(limits.idleSeconds),
        absoluteSeconds: z.int().min(1).max(limits.absoluteSeconds).optional(),
      })
      .optional(),
    defaultMaxAge: z.int().min(0).max(limits.defaultMaxAge).optional(),
    clientId: id,
    resourceAudience: id,
    resourceOrigin: url,
    displayName: z
      .string()
      .min(1)
      .refine((s) => Array.from(s).length <= 100 && !/[\p{Cc}\p{Cs}]/u.test(s)),
    version: z.int().nonnegative(),
    redirectUris: z.array(url).min(1),
    postLogoutRedirectUris: z.array(url),
  })
  .refine(
    (a) =>
      new URL(a.resourceOrigin).origin === a.resourceOrigin &&
      [...a.redirectUris, ...a.postLogoutRedirectUris].every(
        (u) =>
          new URL(u).origin === a.resourceOrigin &&
          u === a.resourceOrigin + new URL(u).pathname,
      ),
  );
const snapshot = z
  .strictObject({ revision: z.int().positive(), apps: z.array(app).max(8) })
  .refine(
    (v) =>
      new Set(v.apps.map((a) => a.clientId)).size === v.apps.length &&
      v.apps.every((a) => a.version <= v.revision),
  );
const token = z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/u);
const prepared = z.strictObject({
  csrfToken: token,
  expiresAt: z.int().positive(),
});
const failure = z.strictObject({ error: z.strictObject({ code: z.string() }) });
const path = "/api/admin/apps";
async function request(
  url: string,
  signal: AbortSignal,
  init?: RequestInit,
): Promise<{ status: number; data: unknown }> {
  const response = await fetch(url, {
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    ...init,
  });
  if (response.status === 204) {
    return { status: 204, data: null };
  }
  if (
    response.headers
      .get("content-type")
      ?.split(";")[0]
      ?.trim()
      .toLowerCase() !== "application/json"
  ) {
    throw new Error("Invalid response");
  }
  return { status: response.status, data: await response.json() };
}
function reason(status: number, data: unknown, fallback: Issue): Issue {
  const code = failure.safeParse(data).data?.error.code;
  if (status === 401 && code === "SESSION_EXPIRED") {
    return "expired";
  }
  if (status === 401 && code === "NOT_AUTHENTICATED") {
    return "missing";
  }
  if (status === 503 && code === "REGISTRY_UNAVAILABLE") {
    return "failed";
  }
  if (status === 503 && code === "AUTH_UNAVAILABLE") {
    return "unavailable";
  }
  if (
    (status === 409 && code === "VERSION_CONFLICT") ||
    (status === 404 && code === "APP_NOT_FOUND")
  ) {
    return "conflict";
  }
  if (
    (status === 400 && code === "INVALID_INPUT") ||
    (status === 403 && code === "INVALID_REQUEST") ||
    (status === 413 && code === "BODY_TOO_LARGE")
  ) {
    return "failed";
  }
  return fallback;
}
export async function read(signal: AbortSignal): Promise<Snapshot | Issue> {
  try {
    const { status, data } = await request(path, signal);
    return status === 200
      ? snapshot.parse(data)
      : reason(status, data, "failed");
  } catch {
    return "failed";
  }
}
export async function write(
  change: Edit,
  signal: AbortSignal,
): Promise<Outcome> {
  const method = change.method,
    clientId = method === "POST" ? "" : change.target.clientId;
  let sent = false;
  try {
    const query = new URLSearchParams({ method, clientId });
    const csrf = await request(
      "/api/admin/app-action?" + query.toString(),
      signal,
    );
    if (csrf.status !== 200) {
      return { kind: reason(csrf.status, csrf.data, "failed") };
    }
    const { csrfToken } = prepared.parse(csrf.data);
    const fields =
      method === "DELETE"
        ? {}
        : method === "POST"
          ? change.fields
          : {
              displayName: change.fields.displayName,
              ...(!samePolicy(change.fields, change.target)
                ? {
                    browserContinuation:
                      change.fields.browserContinuation ?? null,
                    sessionPolicy: change.fields.sessionPolicy ?? null,
                    defaultMaxAge: change.fields.defaultMaxAge ?? null,
                  }
                : {}),
              redirectUris: change.fields.redirectUris,
              postLogoutRedirectUris: change.fields.postLogoutRedirectUris,
            };
    const body = JSON.stringify({
      ...fields,
      operationId: crypto.randomUUID(),
      expectedVersion:
        method === "POST" ? change.expectedVersion : change.target.version,
    });
    sent = true;
    const { status, data } = await request(
      path + (clientId ? "/" + clientId : ""),
      signal,
      {
        method,
        body,
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
        },
      },
    );
    if (method === "DELETE" && status === 204) {
      return { kind: "saved" };
    }
    if (method !== "DELETE" && status === (method === "POST" ? 201 : 200)) {
      const result =
        method === "POST"
          ? z.strictObject({ app, clientSecret: token }).parse(data)
          : z.strictObject({ app }).parse(data);
      const saved = result.app;
      if (
        !samePolicy(saved, change.fields) ||
        saved.displayName !== change.fields.displayName ||
        saved.resourceOrigin !== change.fields.resourceOrigin ||
        JSON.stringify(saved.redirectUris) !==
          JSON.stringify(change.fields.redirectUris) ||
        JSON.stringify(saved.postLogoutRedirectUris) !==
          JSON.stringify(change.fields.postLogoutRedirectUris)
      ) {
        return { kind: "unknown" };
      }
      if (
        "clientSecret" in result &&
        typeof result.clientSecret === "string" &&
        saved.clientId === saved.resourceAudience
      ) {
        return { kind: "created", app: saved, secret: result.clientSecret };
      }
      if (
        method === "PATCH" &&
        saved.clientId === clientId &&
        saved.version > change.target.version &&
        saved.resourceAudience === change.target.resourceAudience
      ) {
        return { kind: "saved" };
      }
    }
    return { kind: reason(status, data, "unknown") };
  } catch {
    return { kind: sent ? "unknown" : "failed" };
  }
}
