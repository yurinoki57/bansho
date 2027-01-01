import { expect, it, vi } from "vitest";
import { ResendDelivery } from "../src/adapter/outbound/resend";

it("constructs a Workers request and never forwards credentials on a redirect", async () => {
  const delivery = new ResendDelivery("fictional", "sender@example.test");
  const mail = vi.spyOn(globalThis, "fetch").mockImplementation((url, init) => {
    // fetch の置換だけでは Workers が拒否するオプションを検出できない。
    const request = new Request(url, init);
    expect(request.url).toBe("https://api.resend.com/emails");
    expect(request.method).toBe("POST");
    expect(request.redirect).toBe("manual");
    return Promise.resolve(
      new Response(null, {
        status: 307,
        headers: { Location: "https://other.example.test/" },
      }),
    );
  });
  try {
    expect(await delivery.send("recipient@example.test", "00000000")).toBe(
      "unavailable",
    );
    expect(mail).toHaveBeenCalledTimes(1);
  } finally {
    mail.mockRestore();
  }
});
