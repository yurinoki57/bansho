export interface ProfileRepository {
  readonly save: (
    sessionHash: string,
    version: number,
    name: string,
  ) => Promise<"saved" | "expired" | "conflict">;
}
