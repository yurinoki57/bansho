import { createBootstrapRuntime, repositoryRoot } from "../../../di/bootstrap";
import { parseOptions } from "./options";
import { promptAdmin } from "./prompt";

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2), repositoryRoot);
  if (!options) {
    process.stderr.write(
      "使用方法: admin:create -- --local [--persist-to PATH] または --remote --config PATH\n",
    );
    process.exitCode = 2;
    return;
  }
  const runtime = await createBootstrapRuntime(options);
  try {
    const input = await promptAdmin();
    if (!input) {
      process.stderr.write("対話入力を完了できませんでした。\n");
      process.exitCode = 2;
      return;
    }
    const result = await runtime.createAdmin.execute({
      userId: input.userId,
      password: input.password,
    });
    switch (result.kind) {
      case "created":
        process.stdout.write("初回管理ユーザーを作成しました。\n");
        return;
      case "invalid-input":
        process.stderr.write("入力規則を確認してください。\n");
        process.exitCode = 2;
        return;
      case "already-exists":
        process.stderr.write(
          "管理ユーザーが既に存在します。上書きしません。\n",
        );
        process.exitCode = 3;
        return;
      case "unavailable":
        process.stderr.write(
          "作成結果を確認できませんでした。状態を確認してから再操作してください。\n",
        );
        process.exitCode = 1;
        return;
    }
  } finally {
    await runtime.dispose();
  }
}

main().catch(() => {
  process.stderr.write(
    "作成処理を完了できませんでした。設定と保存先を確認してください。\n",
  );
  process.exitCode = 1;
});
