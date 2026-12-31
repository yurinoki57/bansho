export type PasswordParameters =
  | { readonly N: 32768; readonly r: 8; readonly p: 3 }
  | { readonly N: 1024; readonly r: 8; readonly p: 1 };
export type PasswordRecord = PasswordParameters & {
  readonly version: 1;
  readonly algorithm: "scrypt";
  readonly salt: string;
  readonly derivedKey: string;
};
