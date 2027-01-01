import { EMAIL_POLICY } from "./email";
/** 再設定専用の試行上限。所有確認後はコードの期限から独立して変更を許可する。 */
export const RESET_POLICY = {
  ...EMAIL_POLICY,
  grant: 300000,
  requests: 30,
} as const;
