import type { LoginId, StoredCredential } from "./credentials";
/** 管理ユーザーとは独立した一般ユーザーの不変UUID。ログイン用IDの変更でも保持する。 */
export class GeneralUserId {
  readonly #value: string;
  private constructor(value: string) {
    this.#value = value;
  }
  get value(): string {
    return this.#value;
  }
  static restore(value: string): GeneralUserId | undefined {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(
      value,
    )
      ? new GeneralUserId(value)
      : undefined;
  }
}
/** 表示専用の名前。制御文字を除去で隠さず拒否してから前後空白だけを除く。 */
export class DisplayName {
  readonly #value: string;
  private constructor(value: string) {
    this.#value = value;
  }
  get value(): string {
    return this.#value;
  }
  static create(value: string): DisplayName | undefined {
    if (/[\p{Cc}\p{Cs}\u2028\u2029]/u.test(value)) {
      return undefined;
    }
    const trimmed = value.trim();
    const length = Array.from(trimmed).length;
    return length >= 1 && length <= 100 ? new DisplayName(trimmed) : undefined;
  }
}
/** 競合検出用の版は正の安全な整数に限り、丸めによる同一視を防ぐ。 */
export function isUserVersion(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 1;
}
/**
 * 保護対象へログインする一般ユーザーの同一性・公開属性・保存資格情報を表す。
 * 管理アカウントと区別し、編集では不変UUIDと資格情報を維持して、確認時の版に基づく変更候補を作る。
 * 編集・削除の競合判定を担うが、最新状態との一致と変更の確定は保存時にも検証する。
 */
export class GeneralUser {
  private constructor(
    readonly id: GeneralUserId,
    readonly loginId: LoginId,
    readonly displayName: DisplayName,
    readonly credential: StoredCredential,
    readonly version: number,
  ) {}
  static restore(
    id: GeneralUserId,
    loginId: LoginId,
    displayName: DisplayName,
    credential: StoredCredential,
    version: number,
  ): GeneralUser | undefined {
    return isUserVersion(version)
      ? new GeneralUser(id, loginId, displayName, credential, version)
      : undefined;
  }
  canDelete(expectedVersion: number): boolean {
    return this.version === expectedVersion;
  }
  edit(
    expectedVersion: number,
    loginId: LoginId,
    displayName: DisplayName,
  ):
    | { readonly kind: "changed"; readonly user: GeneralUser }
    | { readonly kind: "conflict" }
    | { readonly kind: "unavailable" } {
    if (expectedVersion !== this.version) {
      return { kind: "conflict" };
    }
    if (this.version === Number.MAX_SAFE_INTEGER) {
      return { kind: "unavailable" };
    }
    return {
      kind: "changed",
      user: new GeneralUser(
        this.id,
        loginId,
        displayName,
        this.credential,
        this.version + 1,
      ),
    };
  }
  static create(
    id: GeneralUserId,
    loginId: LoginId,
    displayName: DisplayName,
    credential: StoredCredential,
  ): GeneralUser {
    return new GeneralUser(id, loginId, displayName, credential, 1);
  }
}
