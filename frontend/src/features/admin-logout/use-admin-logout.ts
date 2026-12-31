import { useEffect, useRef, useState } from "react";
import { adminLogout } from "./api";
import type { LogoutOperation } from "./api";
export type LogoutPhase =
  | "confirm"
  | "pending"
  | "unknown"
  | "expired"
  | "changed"
  | "invalid"
  | "absent"
  | "unavailable";
export type AdminLogoutInitial =
  | { readonly kind: "ready"; readonly operation: LogoutOperation }
  | { readonly kind: "absent" | "expired" | "invalid" | "unavailable" };
/** 管理ログアウトの一時状態と通信を所有する。破壊的操作を再送せず、履歴復帰と古い応答は同じ結果の再確認へ限定する。 */
export function useAdminLogout(
  initial: AdminLogoutInitial,
  navigate: (path: string) => void,
  reload: () => void,
  setHidden: (hidden: boolean) => void,
): {
  readonly phase: LogoutPhase;
  readonly act: (action: "end" | "status" | "cancel") => Promise<void>;
  readonly reopen: () => void;
} {
  const [phase, setPhase] = useState<LogoutPhase>(
    initial.kind === "ready" ? "confirm" : initial.kind,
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
    const show = (event: PageTransitionEvent): void => {
      if (event.persisted) {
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
  async function act(action: "end" | "status" | "cancel"): Promise<void> {
    if (
      busy.current ||
      initial.kind !== "ready" ||
      (action !== "status" && phase !== "confirm")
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
      const result = await adminLogout(
        action,
        initial.operation,
        controller.signal,
      );
      if (current !== generation.current) {
        return;
      }
      if (result.kind === "ended") {
        navigate("/admin/login");
        return;
      }
      if (result.kind === "cancelled") {
        navigate("/admin#admin-logout-entry");
        return;
      }
      setPhase(result.kind === "prepared" ? "confirm" : result.kind);
    } finally {
      clearTimeout(timeout);
      if (current === generation.current) {
        busy.current = false;
        pending.current = undefined;
      }
    }
  }
  return { phase, act, reopen: reload };
}
