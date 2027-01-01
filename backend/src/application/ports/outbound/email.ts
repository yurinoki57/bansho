export interface EmailChallenge {
  readonly id: string;
  readonly address: string;
  readonly proof: string;
  readonly destination: string;
}
/** 送信枠と確認待ちの確保、確認と消費をそれぞれ不可分に行う。 */
export interface EmailRepository {
  reserve(
    hash: string,
    user: string,
    version: number,
    challenge: EmailChallenge,
  ): Promise<"pending" | "limited" | "conflict">;
  reject(id: string): Promise<void>;
  lookup(
    hash: string,
    version: number,
    id: string,
  ): Promise<{ readonly address: string; readonly user: string } | undefined>;
  consume(
    hash: string,
    version: number,
    id: string,
    proof: string,
  ): Promise<"verified" | "wrong" | "invalid">;
}
/** 配信サービスの明示拒否と結果不明を分け、後者では確認待ちを残す。 */
export interface EmailDelivery {
  send(
    address: string,
    code: string,
  ): Promise<"pending" | "rejected" | "unavailable">;
}
/** 照合用の鍵と生コードを永続化層へ渡さないための境界。 */
export interface EmailCodes {
  generate(): string;
  digest(...values: string[]): string;
}
