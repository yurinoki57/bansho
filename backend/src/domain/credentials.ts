/**
 * 正規化済みのログイン用ID。
 * 照合・試行制限のキーであり、不変の内部IDとは区別する。
 */
export class LoginId {
  readonly #value: string;
  private constructor(value: string) {
    this.#value = value;
  }
  get value(): string {
    return this.#value;
  }
  static create(value: string): LoginId | undefined {
    if (
      value.length < 3 ||
      value.length > 64 ||
      /[^A-Za-z0-9_-]/u.test(value)
    ) {
      return undefined;
    }
    return new LoginId(value.toLowerCase());
  }
}
/**
 * 入力規則を満たす生パスワード。
 * 空白やUnicodeの並びを変えず、暗号計算への受け渡しに使う。
 */
export class InputPassword {
  readonly #value: string;
  private constructor(value: string) {
    this.#value = value;
  }
  static create(value: string): InputPassword | undefined {
    let length = 0;
    for (const point of value) {
      const unit = point.charCodeAt(0);
      if (point.length === 1 && unit >= 0xd800 && unit <= 0xdfff) {
        return undefined;
      }
      length++;
      if (length > 128) {
        return undefined;
      }
    }
    return length >= 15 && !/\p{Cc}/u.test(value)
      ? new InputPassword(value)
      : undefined;
  }
  reveal(): string {
    return this.#value;
  }
}
// HTTPの欄別エラー表示でもUseCaseと同じ生成規則を使い、入力規則のずれを防ぐ。
export function normaliseUserId(value: string): string | undefined {
  return LoginId.create(value)?.value;
}
export function isValidPassword(value: string): boolean {
  return InputPassword.create(value) !== undefined;
}
/**
 * 生パスワードと区別する保存済み資格情報。
 * 保存形式の解釈・検証はcrypto Adapterに任せ、同一性は元の記録と比較する。
 */
export class StoredCredential {
  readonly #record: string;
  private constructor(record: string) {
    this.#record = record;
  }
  static restore(record: string): StoredCredential {
    return new StoredCredential(record);
  }
  reveal(): string {
    return this.#record;
  }
  equals(other: StoredCredential): boolean {
    return this.#record === other.#record;
  }
}
/**
 * 管理ユーザーの同一性を表す内部ID。
 * ログイン用IDや資格情報とは別に保持する。
 */
export class AdminAccountId {
  readonly #value: string;
  private constructor(value: string) {
    this.#value = value;
  }
  get value(): string {
    return this.#value;
  }
  static restore(value: string): AdminAccountId | undefined {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(
      value,
    )
      ? new AdminAccountId(value)
      : undefined;
  }
}
/**
 * 管理ユーザーの内部ID・ログイン用ID・資格情報の関連。
 * 存在や資格情報の保持だけで認証済みとは扱わない。
 */
export class AdminAccount {
  constructor(
    readonly id: AdminAccountId,
    readonly loginId: LoginId,
    readonly credential: StoredCredential,
  ) {}
  sameCredential(other: AdminAccount | undefined): boolean {
    return (
      other !== undefined &&
      this.id.value === other.id.value &&
      this.credential.equals(other.credential)
    );
  }
}
