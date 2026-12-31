/** 終了の確定と照会を区別し、照会は対象の変更を受け付けない。 */
export interface IndividualLogout {
  execute(
    input: {
      requestOrigin: string;
      clientId: string;
      clientSecret: string;
      operationId: string;
      proof: string;
    } & ({ kind: "end"; token: string } | { kind: "status" }),
  ): Promise<
    | "ended"
    | "invalid_client"
    | "invalid_request"
    | "conflict"
    | "unknown"
    | "temporarily_unavailable"
  >;
}
