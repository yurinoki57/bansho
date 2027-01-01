import { checkAccount } from "./config.mjs";

export function cloudflareRead(config, environment, request = fetch) {
  checkAccount(config, environment);
  return async (path, allowMissing = false) => {
    const response = await request(
      `https://api.cloudflare.com/client/v4/accounts/${config.accountId}/workers/${path}`,
      {
        method: "GET",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: {
          Authorization: `Bearer ${environment.CLOUDFLARE_API_TOKEN}`,
          "User-Agent": "Bansho-deployment-verification/1",
        },
      },
    );
    const data = await response.json();
    if (
      allowMissing &&
      response.status === 404 &&
      data?.success === false &&
      Array.isArray(data.errors) &&
      data.errors.some((item) => [10007, 10090].includes(item?.code))
    ) {
      return undefined;
    }
    if (
      !response.ok ||
      data?.success !== true ||
      !Object.hasOwn(data, "result")
    ) {
      throw new Error("Workerの実設定を確認できません。");
    }
    return data.result;
  };
}
