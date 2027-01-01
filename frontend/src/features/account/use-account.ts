import { useEffect, useState, useRef } from "react";
import { submit, type Result } from "./api";
interface Controller {
  readonly result: Result | undefined;
  readonly busy: boolean;
  readonly send: (path: string, input: unknown) => void;
}
export function useAccount(reload: () => void): Controller {
  const [result, setResult] = useState<Result>(),
    [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    const stop = (): void => {
      pending.current?.abort();
      pending.current = undefined;
    };
    const hide = (): void => {
      stop();
      document.getElementById("root")?.setAttribute("hidden", "");
    };
    const show = (event: PageTransitionEvent): void => {
      if (event.persisted) {
        reload();
      }
    };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    return (): void => {
      stop();
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
    };
  }, [reload]);
  function send(path: string, input: unknown): void {
    if (pending.current) {
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    if (path !== "/account/logout/status") {
      setResult(undefined);
    }
    const timer = setTimeout(() => {
      controller.abort();
    }, 15000);
    void submit(path, input, controller.signal).then((value) => {
      clearTimeout(timer);
      if (pending.current !== controller) {
        return;
      }
      pending.current = undefined;
      setBusy(false);
      if (value.kind === "pending" || value.kind === "verified") {
        reload();
        return;
      }
      if (value.kind === "saved") {
        window.history.replaceState(null, "", "/account");
      }
      if (path === "/account/logout" || path === "/account/logout/status") {
        setResult(
          value.kind === "ended" || value.kind === "expired"
            ? value
            : { kind: "uncertain" },
        );
      } else {
        setResult(value);
      }
    });
  }
  return { result, busy, send };
}
