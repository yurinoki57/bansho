import type { Fields, App } from "./types";
export const labels = {
  displayName: "表示名",
  resourceOrigin: "アプリのオリジン",
  redirectUris: "ログイン後の戻り先（Redirect URI）",
  postLogoutRedirectUris: "ログアウト後の戻り先",
};
export const keys = [
  "displayName",
  "resourceOrigin",
  "redirectUris",
  "postLogoutRedirectUris",
] as const;
export type Errors = Partial<Record<keyof Fields, string | undefined>>;
export function validate(fields: Fields, apps: App[], target?: App): Errors {
  const errors: Errors = {};
  const { displayName, resourceOrigin } = fields;
  if (
    !displayName ||
    Array.from(displayName).length > 100 ||
    /[\p{Cc}\p{Cs}]/u.test(displayName)
  ) {
    errors.displayName = "表示名を1〜100文字で入力してください。";
  } else if (
    apps.some((app) => app !== target && app.displayName === displayName)
  ) {
    errors.displayName = "この表示名は使用されています。";
  }
  try {
    const url = new URL(resourceOrigin);
    if (
      url.protocol !== "https:" ||
      url.origin !== resourceOrigin ||
      url.origin === window.location.origin ||
      (url.port &&
        ![url.hostname, window.location.hostname].every((host) =>
          ["localhost", "127.0.0.1", "[::1]"].includes(host),
        ))
    ) {
      throw new Error();
    }
  } catch {
    errors.resourceOrigin =
      "番所以外のHTTPSオリジンを末尾の / なしで入力してください。";
  }
  for (const key of ["redirectUris", "postLogoutRedirectUris"] as const) {
    const values = fields[key];
    if (
      !values.length ||
      values.some((v) => {
        try {
          const u = new URL(v);
          return (
            u.origin !== resourceOrigin ||
            u.origin + u.pathname !== v ||
            /\*|%[2-7][a-f0-9]/iu.test(v)
          );
        } catch {
          return true;
        }
      })
    ) {
      errors[key] =
        "同じオリジンのURLを入力してください。クエリやフラグメントは使えません。";
    } else if (new Set(values).size !== values.length) {
      errors[key] = "重複するURLを削除してください。";
    }
  }
  return errors;
}
