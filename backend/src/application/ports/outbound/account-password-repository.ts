export interface PasswordSnapshot {
  readonly id: string;
  readonly version: number;
  readonly record: string;
  readonly blocked: boolean;
}
export interface AccountPasswordRepository {
  readonly find: (hash: string) => Promise<PasswordSnapshot | undefined>;
  readonly confirm: (
    hash: string,
    prior: PasswordSnapshot,
    operationId: string,
    replacement: string | undefined,
  ) => Promise<"changed" | "incorrect" | "limited" | "conflict">;
}
