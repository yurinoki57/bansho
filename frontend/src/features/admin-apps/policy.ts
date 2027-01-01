export interface Policy {
  browserContinuation?: boolean | undefined;
  sessionPolicy?:
    { idleSeconds: number; absoluteSeconds?: number | undefined } | undefined;
  defaultMaxAge?: number | undefined;
}
export const durations = [
  "idleSeconds",
  "absoluteSeconds",
  "defaultMaxAge",
] as const;
export type Duration = (typeof durations)[number];
export const titles = {
  browserContinuation: "短期セッション終了後の継続利用",
  idleSeconds: "アプリの無操作期限",
  absoluteSeconds: "アプリの絶対期限",
  defaultMaxAge: "再認証までの経過時間（既定値）",
};
export const units = [
  { name: "日", factor: 86400 },
  { name: "時間", factor: 3600 },
  { name: "分", factor: 60 },
  { name: "秒", factor: 1 },
];
export const limits = {
  idleSeconds: 259200,
  absoluteSeconds: 31536000,
  defaultMaxAge: 43200,
};
export const ranges = {
  idleSeconds: "1秒〜72時間",
  absoluteSeconds: "1秒〜365日",
  defaultMaxAge: "0秒〜12時間",
};
type Amount = { value: string; factor: number };
function split(seconds?: number): Amount {
  const factor =
    seconds === undefined
      ? 3600
      : seconds === 0
        ? 1
        : (units.find((u) => seconds % u.factor === 0)?.factor ?? 1);
  return {
    value: seconds === undefined ? "" : String(seconds / factor),
    factor,
  };
}
export function initialPolicy(source?: Policy): Draft {
  return {
    browserContinuation: source?.browserContinuation,
    idleSeconds: split(source?.sessionPolicy?.idleSeconds),
    absoluteSeconds: split(source?.sessionPolicy?.absoluteSeconds),
    defaultMaxAge: split(source?.defaultMaxAge),
  };
}
export type Draft = Record<Duration, Amount> & {
  browserContinuation: boolean | undefined;
};
export type PolicyErrors = Partial<Record<Duration, string>>;
export function parsePolicy(draft: Draft): {
  policy: Policy;
  errors: PolicyErrors;
} {
  const errors: PolicyErrors = {};
  const seconds: Partial<Record<Duration, number>> = {};
  for (const k of durations) {
    const { value, factor } = draft[k];
    if (value === "") {
      continue;
    }
    const n = Number(value) * factor;
    if (
      !/^[0-9]+$/u.test(value) ||
      n < (k === "defaultMaxAge" ? 0 : 1) ||
      n > limits[k]
    ) {
      errors[k] = ranges[k] + "の範囲で整数を入力してください。";
    } else {
      seconds[k] = n;
    }
  }
  if (!draft.idleSeconds.value && draft.absoluteSeconds.value) {
    errors.absoluteSeconds =
      "無操作期限を指定するか、絶対期限を空欄にしてください。";
  }
  const { idleSeconds, absoluteSeconds, defaultMaxAge } = seconds;
  const policy: Policy = {
    browserContinuation: draft.browserContinuation,
    sessionPolicy:
      idleSeconds === undefined ? undefined : { idleSeconds, absoluteSeconds },
    defaultMaxAge,
  };
  return { errors, policy };
}
export function samePolicy(a: Policy, b: Policy): boolean {
  return (
    a.browserContinuation === b.browserContinuation &&
    a.defaultMaxAge === b.defaultMaxAge &&
    a.sessionPolicy?.idleSeconds === b.sessionPolicy?.idleSeconds &&
    a.sessionPolicy?.absoluteSeconds === b.sessionPolicy?.absoluteSeconds
  );
}
export function describe(policy: Policy, key: keyof typeof titles): string {
  if (key === "browserContinuation") {
    return policy.browserContinuation === undefined
      ? "未設定（無効）"
      : policy.browserContinuation
        ? "有効"
        : "無効";
  }
  const { value, factor } = initialPolicy(policy)[key];
  return value
    ? value + (units.find((u) => u.factor === factor)?.name ?? "秒")
    : "未設定";
}
