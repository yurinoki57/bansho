import type { Policy } from "./policy";
export interface Fields extends Policy {
  displayName: string;
  resourceOrigin: string;
  redirectUris: string[];
  postLogoutRedirectUris: string[];
}
export interface App extends Fields {
  clientId: string;
  resourceAudience: string;
  version: number;
}
export interface Snapshot {
  revision: number;
  apps: App[];
}
export type Edit =
  | { method: "POST"; expectedVersion: number; fields: Fields }
  | { method: "PATCH"; target: App; fields: Fields }
  | { method: "DELETE"; target: App };
export type Issue =
  "expired" | "missing" | "unavailable" | "failed" | "conflict" | "unknown";
export type Outcome =
  | { kind: "created"; app: App; secret: string }
  | { kind: "saved" }
  | { kind: Issue };
