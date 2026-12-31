import { readCookie } from "../cookies";
export function readAuthorizationCookies(header: string | null):
  | {
      readonly browserToken: string | undefined;
      readonly sessionToken: string | undefined;
    }
  | undefined {
  const names = ["__Host-bansho_user_prelogin", "__Host-bansho_user_session"];
  for (const name of names) {
    if (
      (header ?? "")
        .split(";")
        .filter((p) => p.trim().split("=", 1)[0] === name).length > 1
    ) {
      return undefined;
    }
  }
  return {
    browserToken: readCookie(header, names[0] ?? ""),
    sessionToken: readCookie(header, names[1] ?? ""),
  };
}
