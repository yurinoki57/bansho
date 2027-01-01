import {
  managedSecrets,
  verifyRegistry,
  initializeRegistry,
} from "./cloudflare/managed-apps.mjs";
import { inspect } from "./cloudflare/d1.mjs";
import { open } from "node:fs/promises";
import { resolve } from "node:path";
import { ROOT, withWrangler } from "./cloudflare/wrangler.mjs";
import {
  readConfig,
  requirePrivatePath,
  checkAccount,
  writePrivateJson,
} from "./cloudflare/config.mjs";
import { cloudflareRead } from "./cloudflare/api.mjs";
import {
  readWorker,
  verifyWorker,
  workerWranglerConfig,
  deployWorker,
} from "./cloudflare/worker.mjs";
import { readOidcDeployment, withOidcSecrets } from "./cloudflare/oidc.mjs";
import { qualityCheckedCommit } from "./cloudflare/quality.mjs";
async function main() {
  const [action, ...args] = process.argv.slice(2);
  const options = {};
  while (args.length) {
    const key = args.shift();
    if (
      ![
        "--config",
        "--managed-apps",
        "--writers-stopped",
        "--expect-version",
        "--output",
        "--access-confirmed",
        "--oidc-config",
        "--signing-keys",
        "--email-config",
        "--rp-manifest",
        "--enable-logout",
        "--previous-oidc-config",
        "--previous-signing-keys",
        "--restore-legacy-rp",
      ].includes(key) ||
      Object.hasOwn(options, key)
    ) {
      throw new Error("Unknown option");
    }
    if (
      key === "--enable-logout" ||
      key === "--access-confirmed" ||
      key === "--managed-apps" ||
      key === "--writers-stopped" ||
      key === "--restore-legacy-rp"
    ) {
      options[key] = true;
    } else {
      const value = args.shift();
      if (!value || value.startsWith("--")) {
        throw new Error("Missing option value");
      }
      options[key] = value;
    }
  }
  if (
    ![
      "inspect",
      "deploy",
      "render-config",
      "plan-apps",
      "initialize-apps",
    ].includes(action) ||
    typeof options["--config"] !== "string" ||
    typeof options["--output"] !== "string"
  ) {
    throw new Error("Explicit config and private output required");
  }
  await requirePrivatePath(options["--config"], ROOT);
  await requirePrivatePath(options["--output"], ROOT);
  const config = await readConfig(options["--config"]);
  const managed = options["--managed-apps"] === true;
  const initialize = action === "plan-apps" || action === "initialize-apps";
  if (
    managed &&
    (initialize ||
      options["--restore-legacy-rp"] ||
      options["--oidc-config"] ||
      options["--rp-manifest"] ||
      options["--previous-oidc-config"] ||
      options["--previous-signing-keys"])
  ) {
    throw new Error("Mixed sources");
  }
  if (options["--email-config"] && !managed) {
    throw new Error("Managed apps required for email");
  }
  const oidc = managed
    ? await managedSecrets(options["--signing-keys"], options["--email-config"])
    : await readOidcDeployment(
        config,
        options["--oidc-config"],
        options["--signing-keys"],
        options["--rp-manifest"],
        options["--previous-oidc-config"],
        options["--previous-signing-keys"],
        options["--enable-logout"] === true,
      );
  const features = {
    oidcEnabled: Boolean(oidc),
    emailEnabled: Boolean(options["--email-config"]),
    logoutEnabled: options["--enable-logout"] === true,
  };
  const restoreLegacy = options["--restore-legacy-rp"] === true;
  if (
    restoreLegacy &&
    (action !== "deploy" || features.logoutEnabled || !oidc)
  ) {
    throw new Error("Invalid legacy RP restoration");
  }
  if (action === "render-config") {
    await writePrivateJson(
      resolve(options["--output"]),
      workerWranglerConfig(config, features),
    );
    console.log(
      "固定Wrangler用の私有設定を保存しました。クラウドの操作は行っていません。",
    );
    return;
  }
  checkAccount(config, process.env);
  const output = await open(resolve(options["--output"]), "wx", 0o600);
  try {
    await output.writeFile(JSON.stringify({ state: "unconfirmed" }));
    await output.sync();
    const get = cloudflareRead(config, process.env);
    let result;
    if (initialize) {
      result = await withWrangler(config, process.env, (run) =>
        initializeRegistry(config, run, get, {
          oidc,
          expectedVersion: options["--expect-version"],
          writersStopped: options["--writers-stopped"],
          logoutEnabled: features.logoutEnabled,
          apply: action === "initialize-apps",
        }),
      );
    } else if (action === "inspect") {
      const state = await readWorker(config, get);
      if (state) {
        verifyWorker(config, state, false, features);
      }
      result = state
        ? {
            state: "existing",
            versionId: state.versionId,
            deploymentId: state.deploymentId,
            entryEnabled: state.subdomain.enabled,
            mode: state.version.resources.bindings.find(
              (item) => item.name === "OPERATING_MODE",
            ).text,
            crons: state.schedules.map((item) => item.cron),
          }
        : { state: "absent" };
    } else {
      const commit = await qualityCheckedCommit();
      const closeEntry = async () => {
        const closed = { ...config, entryEnabled: false, mode: "maintenance" };
        await withWrangler(
          closed,
          process.env,
          (run) =>
            run([
              "deploy",
              "--message",
              `bansho:${commit}:maintenance`,
              "--no-autoconfig",
            ]),
          workerWranglerConfig(closed, features),
        );
      };
      result = await withOidcSecrets(oidc, (secretsFile) =>
        withWrangler(
          config,
          process.env,
          async (run) => {
            const closedMaintenance =
              config.mode === "maintenance" && !config.entryEnabled;
            const schema = await inspect(
              config,
              run,
              managed && !closedMaintenance,
            );
            if (managed && schema.applied < 22) {
              throw new Error("Managed registry required");
            }
            if (schema.pending === 0 || managed) {
              await verifyRegistry(
                config,
                run,
                managed,
                features.logoutEnabled,
              );
            }
            return deployWorker(config, run, get, {
              expectedVersion: options["--expect-version"],
              accessConfirmed: options["--access-confirmed"] === true,
              commit,
              closeEntry,
              ...features,
              restoreLegacy,
              secretsFile,
            });
          },
          workerWranglerConfig(config, features),
        ),
      );
    }
    await output.truncate(0);
    await output.write(JSON.stringify(result, null, 2) + "\n", 0, "utf8");
    await output.sync();
    console.log("操作結果を照合し、私有記録へ保存しました。");
  } finally {
    await output.close();
  }
}
main().catch(() => {
  console.error(
    "Worker操作を完了・確認できませんでした。再送せず私有記録・稼働版・公開入口を照合してください。秘密値は表示していません。",
  );
  process.exitCode = 1;
});
