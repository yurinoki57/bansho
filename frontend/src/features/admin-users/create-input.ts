export interface CreateInput {
  readonly userId: string;
  readonly displayName: string;
  readonly password: string;
}
export type CreateField = keyof CreateInput;
export type CreateErrors = Partial<Record<CreateField, "required" | "format">>;
export function checkUserInput(
  input: Pick<CreateInput, "userId" | "displayName">,
): Pick<CreateErrors, "userId" | "displayName"> {
  const fields: CreateErrors = {};
  if (input.userId.length === 0) {
    fields.userId = "required";
  } else if (!/^[A-Za-z0-9_-]{3,64}$/u.test(input.userId)) {
    fields.userId = "format";
  }
  if (input.displayName.trim().length === 0) {
    fields.displayName = "required";
  } else if (
    /[\p{Cc}\p{Cs}\u2028\u2029]/u.test(input.displayName) ||
    Array.from(input.displayName.trim()).length > 100
  ) {
    fields.displayName = "format";
  }
  return fields;
}
export function checkCreateInput(input: CreateInput): CreateErrors {
  const fields: CreateErrors = checkUserInput(input);
  if (input.password.length === 0) {
    fields.password = "required";
  } else if (
    /[\p{Cc}\p{Cs}]/u.test(input.password) ||
    Array.from(input.password).length < 15 ||
    Array.from(input.password).length > 128
  ) {
    fields.password = "format";
  }
  return fields;
}
export function createFieldMessage(
  field: CreateField,
  error: "required" | "format",
): string {
  const label = {
    userId: "ユーザーID",
    displayName: "表示名",
    password: "初期パスワード",
  }[field];
  if (error === "required") {
    return `${label}を入力してください。`;
  }
  switch (field) {
    case "userId":
      return "ユーザーIDは3〜64文字の半角英数字・ハイフン・アンダースコアで入力してください。";
    case "displayName":
      return "表示名は改行・制御文字を含めず、前後の空白除去後に1〜100文字で入力してください。";
    case "password":
      return "初期パスワードは制御文字を含めず15〜128文字で入力してください。";
  }
}
