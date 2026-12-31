import { useEffect, useRef, useState } from "react";
import { generalLogout } from "./api";
import type { GeneralLogoutInitial, LogoutPhase } from "./types";
/** 二重操作と古い応答を排除し、通信不明・履歴復帰後は照会だけを許す。残るRP操作は照会後の本人操作でのみ再送する。 */
export function useGeneralLogout(
  initial: GeneralLogoutInitial,
  navigate: (path: string) => void,
  setHidden: (hidden: boolean) => void,
): {
  readonly phase: LogoutPhase;
  readonly act: (
    action: "end" | "status" | "cancel" | "continue",
  ) => Promise<void>;
} {
  const [phase, setPhase] = useState<LogoutPhase>(
    initial.kind === "op"
      ? initial.alreadyEnded
        ? "unknown"
        : "confirm"
      : initial.phase,
  );
  const generation = useRef(0),
    busy = useRef(false),
    pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    const invalidate = (): void => {
      generation.current++;
      pending.current?.abort();
    };
    const hide = (): void => {
      setHidden(true);
      invalidate();
    };
    const show = (e: PageTransitionEvent): void => {
      if (e.persisted) {
        busy.current = false;
        setPhase("unknown");
        setHidden(false);
      }
    };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    return (): void => {
      invalidate();
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
    };
  }, [setHidden]);
  async function act(
    action: "end" | "status" | "cancel" | "continue",
  ): Promise<void> {
    if (
      busy.current ||
      (action !== "status" &&
        (action === "continue" ? phase !== "remaining" : phase !== "confirm"))
    ) {
      return;
    }
    busy.current = true;
    const current = ++generation.current,
      controller = new AbortController();
    pending.current = controller;
    setPhase("pending");
    const timeout = setTimeout(() => {
      controller.abort();
    }, 15000);
    try {
      const r = await generalLogout(action, initial, controller.signal);
      if (current !== generation.current) {
        return;
      }
      if (r.kind === "cancelled" && initial.kind === "op") {
        navigate(
          initial.operation.resourceOrigin +
            (initial.operation.rpBound
              ? "/bansho/logout/cancel?state=" +
                encodeURIComponent(initial.operation.state)
              : "/"),
        );
        return;
      }
      if (r.kind === "signout" && r.next) {
        navigate(r.next);
        return;
      }
      if (r.kind === "ended") {
        if (r.next) {
          navigate(r.next);
          return;
        }
        setPhase("op-ended");
        return;
      }
      if (r.kind === "prepared") {
        setPhase("confirm");
        return;
      }
      setPhase(
        r.kind === "cancelled" || r.kind === "signout" ? "unknown" : r.kind,
      );
    } finally {
      clearTimeout(timeout);
      if (current === generation.current) {
        busy.current = false;
        pending.current = undefined;
      }
    }
  }
  return { phase, act };
}
