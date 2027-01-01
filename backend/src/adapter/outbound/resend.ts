import type { EmailDelivery } from "../../application/ports/outbound/email";
import { z } from "zod";
export class ResendDelivery implements EmailDelivery {
  constructor(
    private readonly key: string,
    private readonly from: string,
    private readonly purpose: "register" | "reset" = "register",
  ) {}
  async send(address: string, code: string): ReturnType<EmailDelivery["send"]> {
    // 現行のWorkersでは error は送信前に例外になる。転送先に認証情報を渡さず、3xxは結果不明とする。
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + this.key,
        "Content-Type": "application/json",
      },
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        from: this.from,
        to: [address],
        subject:
          this.purpose === "reset"
            ? "番所のパスワード再設定"
            : "番所のメールアドレス確認",
        text:
          (this.purpose === "reset"
            ? "パスワード再設定の確認コードは "
            : "確認コードは ") +
          code +
          " です。10分以内に番所で入力してください。心当たりがない場合は、このメールを破棄してください。",
      }),
    });
    if (
      response.status >= 400 &&
      response.status < 500 &&
      response.status !== 408
    ) {
      return "rejected";
    }
    if (
      response.status !== 200 ||
      !z.object({ id: z.uuid() }).safeParse(await response.json()).success
    ) {
      return "unavailable";
    }
    return "pending";
  }
}
