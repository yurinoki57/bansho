export interface AccountQueries {
  readonly find: (sessionHash: string) => Promise<
    | {
        readonly userId: string;
        readonly version: number;
        readonly displayName: string;
        readonly email: string;
        readonly emailRequest: string;
      }
    | undefined
  >;
}
