import type { AuthTokens } from "../ports/outbound/auth-tokens";
/**
 * 一般ログインのフォームとブラウザーを結び付ける、認証前トークン候補の生成を担当する。
 * 要求・CSRF・ブラウザーの元値とハッシュ、および既存ブラウザー値のハッシュを保存操作へ渡せる形に揃える。
 * 保存や要求の有効性判断は行わず、UseCaseが保存確定を確認するまでCookieやフォームへ公開しない。
 */
export class GeneralLoginPreparationService {
  constructor(private readonly tokens: AuthTokens) {}
  prepare(existingBrowserToken?: string): {
    readonly request: { readonly value: string; readonly hash: string };
    readonly csrf: { readonly value: string; readonly hash: string };
    readonly browser: { readonly value: string; readonly hash: string };
    readonly existingBrowserHash: string | undefined;
  } {
    return {
      request: this.tokens.create(),
      csrf: this.tokens.create(),
      browser: this.tokens.create(),
      existingBrowserHash:
        existingBrowserToken === undefined
          ? undefined
          : this.tokens.hash(existingBrowserToken),
    };
  }
}
