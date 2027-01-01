import { resolve } from "node:path";
import { ROOT, databaseWranglerConfig } from "./wrangler.mjs";
import { inspect, query } from "./d1.mjs";
const UUID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;

export function workerWranglerConfig(
  config,
  { oidcEnabled = false, logoutEnabled = false } = {},
) {
  if (logoutEnabled && !oidcEnabled) {
    throw new Error("Logout requires OIDC");
  }
  if (config.databaseId === null) {
    throw new Error("初期化済みのDB IDが必要です。");
  }
  return {
    ...databaseWranglerConfig(config),
    main: resolve(ROOT, "backend/src/index.ts"),
    compatibility_flags: ["nodejs_compat"],
    workers_dev: config.entryEnabled,
    preview_urls: false,
    vars: {
      PUBLIC_ORIGIN: config.publicOrigin,
      OPERATING_MODE: config.mode,
      PASSWORD_HASH_PROFILE: "standard-v1",
      ...(oidcEnabled ? { OIDC_ENABLED: "true" } : {}),
      ...(logoutEnabled ? { OIDC_LOGOUT_ENABLED: "true" } : {}),
    },
    assets: {
      directory: resolve(ROOT, "frontend/dist"),
      binding: "ASSETS",
      run_worker_first: true,
      html_handling: "none",
      not_found_handling: "none",
    },
    triggers: { crons: config.mode === "normal" ? ["0 3 * * *"] : [] },
    observability: { enabled: false },
    logpush: false,
    tail_consumers: [],
    upload_source_maps: false,
  };
}
export async function readWorker(config, get) {
  const account = await get("subdomain");
  if (account?.subdomain !== config.accountSubdomain) {
    throw new Error("アカウント側subdomainが一致しません。");
  }
  const path = `scripts/${config.workerName}`;
  const deployments = await get(`${path}/deployments`, true);
  if (deployments === undefined) {
    return undefined;
  }
  const latest = deployments?.deployments?.[0];
  if (
    !Array.isArray(latest?.versions) ||
    latest.versions.length !== 1 ||
    latest.versions[0]?.percentage !== 100 ||
    !UUID.test(latest.versions[0]?.version_id)
  ) {
    throw new Error("単一の稼働版を識別できません。");
  }
  const versionId = latest.versions[0].version_id;
  const version = await get(`${path}/versions/${versionId}`);
  const subdomain = await get(`${path}/subdomain`);
  const schedules = await get(`${path}/schedules`);
  const settings = await get(`${path}/script-settings`);
  if (
    version?.id !== versionId ||
    typeof subdomain?.enabled !== "boolean" ||
    typeof subdomain?.previews_enabled !== "boolean" ||
    !Array.isArray(schedules?.schedules)
  ) {
    throw new Error("Worker設定の構造が不正です。");
  }
  return {
    versionId,
    deploymentId: latest.id,
    version,
    subdomain,
    schedules: schedules.schedules,
    settings,
  };
}
// The management API represents an unconfigured/disabled observability value as null.
// Undefined is not evidence of a disabled setting; nested opt-ins must also be off.
export function observabilityDisabled(value) {
  return (
    value === null ||
    (value?.enabled === false &&
      ["logs", "traces", "agents", "issues"].every(
        (key) => value[key] == null || value[key].enabled === false,
      ))
  );
}
export function verifyWorker(
  config,
  state,
  exact = false,
  { oidcEnabled = false, logoutEnabled = false, emailEnabled = false } = {},
) {
  const bindings = state?.version?.resources?.bindings;
  const runtime = state?.version?.resources?.script_runtime;
  if (
    !Array.isArray(bindings) ||
    (logoutEnabled && !oidcEnabled) ||
    runtime?.compatibility_date !== "2026-11-30" ||
    !Array.isArray(runtime.compatibility_flags) ||
    runtime.compatibility_flags.length !== 1 ||
    runtime.compatibility_flags[0] !== "nodejs_compat" ||
    state.subdomain.previews_enabled !== false
  ) {
    throw new Error("Workerの構成が契約と一致しません。");
  }
  if (
    !observabilityDisabled(state.settings?.observability) ||
    state.settings.logpush === true ||
    (state.settings.tail_consumers?.length ?? 0) !== 0
  ) {
    throw new Error("永続ログや外部ログ出力の停止を確認できません。");
  }
  const expected = [
    ["DB", "d1", "id", config.databaseId],
    ["ASSETS", "assets"],
    ["PUBLIC_ORIGIN", "plain_text", "text", config.publicOrigin],
  ];
  if (oidcEnabled) {
    expected.push(
      ["OIDC_CONFIG", "secret_text"],
      ["OIDC_SIGNING_KEYS", "secret_text"],
      ["OIDC_ENABLED", "plain_text", "text", "true"],
    );
  }
  if (logoutEnabled) {
    expected.push(["OIDC_LOGOUT_ENABLED", "plain_text", "text", "true"]);
  }
  if (emailEnabled) {
    if (!oidcEnabled) {
      throw new Error("OIDC required for email");
    }
    expected.push(
      ["EMAIL_FROM", "secret_text"],
      ["EMAIL_CODE_KEY", "secret_text"],
      ["RESEND_API_KEY", "secret_text"],
    );
  }
  if (bindings.some((item) => item?.name === "PASSWORD_HASH_PROFILE")) {
    expected.push([
      "PASSWORD_HASH_PROFILE",
      "plain_text",
      "text",
      "standard-v1",
    ]);
  }
  // OPERATING_MODE は許容する値が二つあるので別に照合する。
  if (bindings.length !== expected.length + 1) {
    throw new Error("Unexpected Worker bindings");
  }
  for (const [name, type, field, value] of expected) {
    const matches = bindings.filter((item) => item?.name === name);
    if (
      matches.length !== 1 ||
      matches[0].type !== type ||
      (field && matches[0][field] !== value)
    ) {
      throw new Error("WorkerのBindingが一致しません。");
    }
  }
  const modes = bindings.filter((item) => item?.name === "OPERATING_MODE");
  if (
    modes.length !== 1 ||
    modes[0].type !== "plain_text" ||
    !["normal", "maintenance"].includes(modes[0].text)
  ) {
    throw new Error("Workerの運用状態が不正です。");
  }
  if (
    exact &&
    (modes[0].text !== config.mode ||
      state.subdomain.enabled !== config.entryEnabled ||
      JSON.stringify(state.schedules.map((item) => item.cron)) !==
        JSON.stringify(config.mode === "normal" ? ["0 3 * * *"] : []))
  ) {
    throw new Error("配備後の公開・運用状態が一致しません。");
  }
}
export async function probeAccess(config, request = fetch) {
  const response = await request(config.publicOrigin + "/admin/login", {
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
    headers: { "User-Agent": "Bansho-entry-verification/1" },
  });
  if (![302, 303, 307].includes(response.status)) {
    throw new Error("Access未認証での入口保護を確認できません。");
  }
  const target = new URL(
    response.headers.get("Location") ?? "",
    config.publicOrigin,
  );
  if (
    target.protocol !== "https:" ||
    !target.hostname.endsWith(".cloudflareaccess.com") ||
    !target.pathname.startsWith("/cdn-cgi/access/login/")
  ) {
    throw new Error("Accessの入口へ案内されていません。");
  }
}
export async function deployWorker(
  config,
  run,
  get,
  {
    expectedVersion,
    accessConfirmed,
    commit,
    closeEntry,
    request = fetch,
    oidcEnabled = false,
    logoutEnabled = false,
    emailEnabled = false,
    restoreLegacy = false,
    secretsFile,
  },
) {
  if (
    !/^[a-f0-9]{40}$/u.test(commit) ||
    !(expectedVersion === "none" || UUID.test(expectedVersion))
  ) {
    throw new Error("対象Git版と稼働版の明示指定が必要です。");
  }
  if (config.entryEnabled && !accessConfirmed) {
    throw new Error("本人によるAccess保護と許可対象の確認が必要です。");
  }
  if (
    (logoutEnabled && !oidcEnabled) ||
    (restoreLegacy && (!oidcEnabled || logoutEnabled))
  ) {
    throw new Error("Invalid RP transition");
  }
  if (oidcEnabled !== (typeof secretsFile === "string")) {
    throw new Error("OIDC secret upload boundary mismatch");
  }
  await inspect(
    config,
    run,
    config.mode !== "maintenance" || config.entryEnabled,
  );
  if (config.mode === "normal") {
    const accounts = await query(
      run,
      "SELECT COUNT(*) AS count FROM admin_account",
    );
    if (accounts.length !== 1 || accounts[0]?.count !== 1) {
      throw new Error("初回管理ユーザーを確認できません。");
    }
  }
  const before = await readWorker(config, get);
  const hadLogout =
    before?.version.resources.bindings.some(
      (item) => item.name === "OIDC_LOGOUT_ENABLED",
    ) ?? false;
  // 登録の指定漏れと意図した旧RPへの復旧を区別する。
  if (restoreLegacy !== (hadLogout && !logoutEnabled)) {
    throw new Error("Unexpected RP restoration");
  }
  if (before) {
    const existingOidc = before.version.resources.bindings.some((item) =>
      item.name.startsWith("OIDC_"),
    );
    verifyWorker(config, before, false, {
      oidcEnabled: oidcEnabled && existingOidc,
      logoutEnabled: hadLogout,
      emailEnabled:
        emailEnabled &&
        before.version.resources.bindings.some(
          (item) => item.name === "EMAIL_CODE_KEY",
        ),
    });
    if (before.versionId !== expectedVersion) {
      throw new Error("稼働版が期待値から変化しています。");
    }
  } else if (expectedVersion !== "none" || config.entryEnabled) {
    throw new Error("初回は入口無効で配備してください。");
  }
  try {
    await run([
      "deploy",
      "--message",
      `bansho:${commit}:${config.mode}`,
      "--no-autoconfig",
      ...(secretsFile ? ["--secrets-file", secretsFile] : []),
    ]);
    const after = await readWorker(config, get);
    verifyWorker(config, after, true, {
      oidcEnabled,
      logoutEnabled,
      emailEnabled,
    });
    if (
      after.version?.annotations?.["workers/message"] !==
        `bansho:${commit}:${config.mode}` ||
      after.versionId === before?.versionId
    ) {
      throw new Error("新しい配備版とGit版を照合できません。");
    }
    if (config.entryEnabled) {
      await probeAccess(config, request);
    }
    return {
      versionId: after.versionId,
      deploymentId: after.deploymentId,
      commit,
      mode: config.mode,
      entryEnabled: config.entryEnabled,
    };
  } catch {
    if (config.entryEnabled) {
      await closeEntry();
      const closed = await readWorker(config, get);
      if (
        !closed ||
        closed.subdomain.enabled ||
        closed.subdomain.previews_enabled
      ) {
        throw new Error(
          "結果不明です。入口の閉鎖も確認できません。運用者が直ちに確認してください。",
        );
      }
    }
    throw new Error(
      "配備結果を確認できません。再送せず稼働版と入口を照合してください。",
    );
  }
}
