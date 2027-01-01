import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

export interface AdminPromptInput {
  readonly userId: string;
  readonly password: string;
}

export async function promptAdmin(): Promise<AdminPromptInput | undefined> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    return undefined;
  }
  let hidden = false;
  const output = new Writable({
    write(chunk: Buffer, _encoding, callback): void {
      if (!hidden) {
        process.stdout.write(chunk);
      }
      callback();
    },
  });
  const readline = createInterface({
    input: process.stdin,
    output,
    terminal: true,
  });
  const abort = new AbortController();
  readline.on("close", () => {
    abort.abort();
  });
  readline.on("SIGINT", () => {
    abort.abort();
  });
  try {
    const userId = await readline.question("ユーザーID: ", {
      signal: abort.signal,
    });
    process.stdout.write("パスワード: ");
    hidden = true;
    const password = await readline.question("", { signal: abort.signal });
    hidden = false;
    process.stdout.write("\nパスワード（確認）: ");
    hidden = true;
    const confirmation = await readline.question("", { signal: abort.signal });
    process.stdout.write("\n");
    return password === confirmation ? { userId, password } : undefined;
  } catch {
    return undefined;
  } finally {
    hidden = false;
    readline.close();
  }
}
