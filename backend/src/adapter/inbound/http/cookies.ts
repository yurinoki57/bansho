export function readCookie(
  header: string | null,
  name: string,
): string | undefined {
  const values = (header ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.split("=", 1)[0] === name);
  if (values.length !== 1) {
    return undefined;
  }
  return values[0]?.slice(name.length + 1);
}

export function hasDuplicateAuthCookie(header: string | null): boolean {
  return ["__Host-bansho_admin_session", "__Host-bansho_admin_login"].some(
    (name) =>
      (header ?? "")
        .split(";")
        .filter((part) => part.trim().split("=", 1)[0] === name).length > 1,
  );
}
