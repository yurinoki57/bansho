import { resolve } from "node:path";
import { ROOT } from "./wrangler.mjs";
import { inspect, query } from "./d1.mjs";
import {
  readWorker,
  verifyWorker,
  probeAccess,
  observabilityDisabled,
} from "./worker.mjs";
export function measurementWranglerConfig(config) {
  if (
    !config.entryEnabled ||
    config.mode !== "normal" ||
    config.databaseId === null
  ) {
    throw new Error("検証済みの通常環境の設定が必要です。");
  }
  return {
    name: config.workerName,
    account_id: config.accountId,
    main: resolve(ROOT, "backend/src/verification/kdf-worker.ts"),
    compatibility_date: "2026-11-30",
    compatibility_flags: ["nodejs_compat"],
    workers_dev: true,
    preview_urls: false,
    vars: { PUBLIC_ORIGIN: config.publicOrigin, MEASUREMENT_FIXTURE: "kdf-v1" },
    d1_databases: [],
    triggers: { crons: [] },
    observability: { enabled: false },
    logpush: false,
    tail_consumers: [],
    upload_source_maps: false,
  };
}
export function verifyMeasurement(config, state) {
  const bindings = state?.version?.resources?.bindings;
  const runtime = state?.version?.resources?.script_runtime;
  if (
    !Array.isArray(bindings) ||
    bindings.length !== 2 ||
    !bindings.some(
      (item) =>
        item?.name === "PUBLIC_ORIGIN" &&
        item.type === "plain_text" &&
        item.text === config.publicOrigin,
    ) ||
    !bindings.some(
      (item) =>
        item?.name === "MEASUREMENT_FIXTURE" &&
        item.type === "plain_text" &&
        item.text === "kdf-v1",
    ) ||
    runtime?.compatibility_date !== "2026-11-30" ||
    JSON.stringify(runtime.compatibility_flags) !==
      JSON.stringify(["nodejs_compat"]) ||
    state.subdomain.enabled !== true ||
    state.subdomain.previews_enabled !== false ||
    state.schedules.length !== 0 ||
    !observabilityDisabled(state.settings?.observability) ||
    state.settings.logpush === true ||
    (state.settings.tail_consumers?.length ?? 0) !== 0 ||
    !/^bansho:[a-f0-9]{40}:kdf-measurement$/u.test(
      state.version?.annotations?.["workers/message"] ?? "",
    )
  ) {
    throw new Error("測定専用版と停止した接続先を確認できません。");
  }
}
export async function switchMeasurement(
  config,
  run,
  get,
  {
    action,
    expectedVersion,
    accessConfirmed,
    commit,
    closeEntry,
    request = fetch,
    d1Run = run,
  },
) {
  measurementWranglerConfig(config);
  if (
    !["deploy", "restore"].includes(action) ||
    !/^[a-f0-9]{40}$/u.test(commit) ||
    !accessConfirmed
  ) {
    throw new Error("測定操作とAccessの確認が必要です。");
  }
  await inspect(config, d1Run, true);
  const accounts = await query(
    d1Run,
    "SELECT COUNT(*) AS count FROM admin_account",
  );
  if (accounts.length !== 1 || accounts[0]?.count !== 1) {
    throw new Error("管理アカウントを確認できません。");
  }
  const before = await readWorker(config, get);
  if (!before || before.versionId !== expectedVersion) {
    throw new Error("期待した稼働版ではありません。");
  }
  if (action === "deploy") {
    verifyWorker(config, before, true);
  } else {
    verifyMeasurement(config, before);
  }
  try {
    const purpose = action === "deploy" ? "kdf-measurement" : "normal";
    await run([
      "deploy",
      "--message",
      `bansho:${commit}:${purpose}`,
      "--no-autoconfig",
    ]);
    const after = await readWorker(config, get);
    if (action === "deploy") {
      verifyMeasurement(config, after);
    } else {
      verifyWorker(config, after, true);
    }
    if (
      after.versionId === before.versionId ||
      after.version?.annotations?.["workers/message"] !==
        `bansho:${commit}:${purpose}`
    ) {
      throw new Error("切替後の版を確認できません。");
    }
    await probeAccess(config, request);
    return {
      purpose,
      versionId: after.versionId,
      deploymentId: after.deploymentId,
      commit,
    };
  } catch {
    await closeEntry();
    const closed = await readWorker(config, get);
    if (
      !closed ||
      closed.subdomain.enabled ||
      closed.subdomain.previews_enabled ||
      closed.schedules.length !== 0
    ) {
      throw new Error(
        "切替結果と閉鎖を確認できません。運用者が直ちに確認してください。",
      );
    }
    throw new Error(
      "切替結果を確認できません。停止を維持して版と入口を照合してください。",
    );
  }
}
