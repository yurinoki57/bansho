/** 依頼元の登録と証明に結び付ける。生のトークンは保存層に渡さない。 */
export interface LogoutProof {
  operationId: string;
  clientId: string;
  registrationHash: string;
  proofHash: string;
}
export type LogoutState = "ended" | "unknown" | "temporarily_unavailable";
/** 対象だけを失効し結果を一括保存する。照会では一切書き込まない。 */
export interface IndividualLogoutStore {
  end(
    input: LogoutProof & { tokenHash: string; audience: string },
  ): Promise<LogoutState>;
  status(input: LogoutProof): Promise<LogoutState>;
}
