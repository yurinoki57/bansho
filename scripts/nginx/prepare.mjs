import { isAbsolute } from "node:path";
import { readNginxConfig, prepareNginx } from "./config.mjs";
async function main() {
  const args = process.argv.slice(2);
  if (
    args.length !== 4 ||
    args[0] !== "--settings" ||
    args[2] !== "--output" ||
    !isAbsolute(args[1]) ||
    !isAbsolute(args[3])
  ) {
    throw new Error("Invalid arguments");
  }
  await prepareNginx(await readNginxConfig(args[1]), args[3]);
  console.log(
    "Private nginx configuration prepared; review and syntax test required before applying",
  );
}
main().catch(() => {
  console.error(
    "nginx設定を生成できません。既存出力は上書きせず、秘密を含む詳細は出力しません。",
  );
  process.exitCode = 1;
});
