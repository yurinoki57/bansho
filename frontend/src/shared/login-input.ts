export type RequiredFields = {
  readonly userId?: "required";
  readonly password?: "required";
};
export type LoginInputCheck =
  | { readonly kind: "valid" }
  | { readonly kind: "required"; readonly fields: RequiredFields }
  | { readonly kind: "invalid" };
export function checkLoginInput(
  userId: string,
  password: string,
): LoginInputCheck {
  const fields: { userId?: "required"; password?: "required" } = {};
  if (userId.length === 0) {
    fields.userId = "required";
  }
  if (password.length === 0) {
    fields.password = "required";
  }
  if (fields.userId || fields.password) {
    return { kind: "required", fields };
  }
  if (
    userId.length < 3 ||
    userId.length > 64 ||
    /[^A-Za-z0-9_-]/u.test(userId)
  ) {
    return { kind: "invalid" };
  }
  let count = 0;
  for (const point of password) {
    const unit = point.charCodeAt(0);
    if (point.length === 1 && unit >= 0xd800 && unit <= 0xdfff) {
      return { kind: "invalid" };
    }
    count++;
    if (count > 128) {
      return { kind: "invalid" };
    }
  }
  return count >= 15 && !/\p{Cc}/u.test(password)
    ? { kind: "valid" }
    : { kind: "invalid" };
}
