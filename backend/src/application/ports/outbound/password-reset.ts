export interface Recipient {
  readonly id: string;
  readonly version: number;
  readonly address: string;
  readonly verified: number;
}
/** 受付と送信枠を制限し、所有確認・変更ごとに保存時点で期限と本人を再照合する。 */
export interface ResetRepository {
  begin(previous: string, hash: string, source: string): Promise<boolean>;
  recipient(login: string): Promise<Recipient | undefined>;
  reserve(
    hash: string,
    user: Recipient,
    loginKey: string,
    destination: string,
    proof: string,
  ): Promise<boolean>;
  reject(hash: string): Promise<void>;
  pending(hash: string): Promise<Recipient | undefined>;
  verify(
    hash: string,
    proof: string,
    next: string,
  ): Promise<"wrong" | "expired" | "verified">;
  credential(hash: string): Promise<string | undefined>;
  complete(hash: string, record: string, replacement: string): Promise<boolean>;
}
