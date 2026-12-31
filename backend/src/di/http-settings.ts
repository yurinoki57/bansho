import { z } from "zod";

const publicOrigin = z.string().refine((value) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === value;
  } catch {
    return false;
  }
});
export function readPublicOrigin(value: unknown): string | undefined {
  const parsed = publicOrigin.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}
