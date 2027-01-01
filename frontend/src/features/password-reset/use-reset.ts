import { useEffect, useRef, useState } from "react";
import { reset } from "./api";
type Step = "request" | "verify" | "complete" | "expired" | "done" | "error";
type ResetState = {
  step: Step;
  busy: boolean;
  seconds: number;
  notice: string;
  login: boolean;
  submit: (value: string) => void;
  resend: () => void;
};
export function useReset(initial: string): ResetState {
  const [step, setStep] = useState<Step>("request"),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [login, setLogin] = useState(false),
    [deadline, setDeadline] = useState(0),
    [seconds, setSeconds] = useState(0);
  const proof = useRef(initial),
    loginId = useRef(""),
    active = useRef<AbortController | null>(null);
  useEffect(
    () => (): void => {
      active.current?.abort();
    },
    [],
  );
  useEffect(() => {
    if (step !== "verify") {
      return;
    }
    let timer: number;
    const update = (): void => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSeconds(left);
      if (left) {
        timer = window.setTimeout(
          update,
          deadline - Date.now() - (left - 1) * 1000,
        );
      }
    };
    update();
    return (): void => {
      window.clearTimeout(timer);
    };
  }, [step, deadline]);
  async function send(input: Parameters<typeof reset>[0]): Promise<void> {
    if (active.current) {
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setNotice("");
    const result = await reset(
      input,
      proof.current,
      AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
    );
    if (controller.signal.aborted) {
      return;
    }
    active.current = null;
    setBusy(false);
    switch (result.kind) {
      case "pending":
        proof.current = result.csrfToken;
        setSeconds(60);
        setDeadline(Date.now() + 60000);
        setStep("verify");
        break;
      case "verified":
        proof.current = result.csrfToken;
        loginId.current = "";
        setStep("complete");
        break;
      case "wrong":
        setNotice("コードを確認できません。入力を確認してください。");
        break;
      case "same":
        setNotice("現在とは異なるパスワードを入力してください。");
        break;
      case "invalid":
        setNotice("15〜128文字で入力してください。");
        break;
      case "done":
      case "expired":
        setStep(result.kind);
        break;
      case "network":
      case "unavailable":
      case "unexpected":
        setLogin(input.action === "complete");
        setStep("error");
    }
  }
  return {
    step,
    notice,
    busy,
    seconds,
    login,
    submit(value): void {
      if (step === "request") {
        loginId.current = value;
        void send({ action: step, userId: value });
      }
      if (step === "verify") {
        void send({ action: step, code: value });
      }
      if (step === "complete") {
        void send({ action: step, password: value });
      }
    },
    resend(): void {
      if (step === "verify" && Date.now() >= deadline) {
        void send({ action: "request", userId: loginId.current });
      }
    },
  };
}
