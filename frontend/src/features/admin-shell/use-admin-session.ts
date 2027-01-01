import { useEffect, useLayoutEffect, useState } from "react";
import { checkSession } from "./api";
export type AdminDisplay = "active" | "checking" | "unavailable";
export interface AdminSessionDisplay {
  readonly kind: AdminDisplay;
  readonly revision: number;
}
export function useAdminSession(
  setHidden: (hidden: boolean) => void,
  navigate: (path: "/admin/login" | "/admin/login?reason=expired") => void,
): AdminSessionDisplay {
  const [display, setDisplay] = useState<AdminSessionDisplay>({
    kind: "active",
    revision: 0,
  });
  useLayoutEffect(() => {
    setHidden(false);
  }, [display, setHidden]);
  useEffect(() => {
    let generation = 0;
    let pending: AbortController | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const hide = (): void => {
      setHidden(true);
      generation++;
      pending?.abort();
      clearTimeout(timeout);
    };
    const show = (event: PageTransitionEvent): void => {
      if (!event.persisted) {
        return;
      }
      setHidden(true);
      const current = ++generation;
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      setDisplay({ kind: "checking", revision: current });
      timeout = setTimeout(() => {
        controller.abort();
      }, 15000);
      void checkSession(controller.signal).then((result) => {
        if (current !== generation) {
          return;
        }
        clearTimeout(timeout);
        switch (result.kind) {
          case "active":
            setDisplay({ kind: "active", revision: current });
            return;
          case "missing":
            navigate("/admin/login");
            return;
          case "expired":
            navigate("/admin/login?reason=expired");
            return;
          case "unavailable":
          case "network-failure":
          case "invalid-response":
          case "aborted":
            setDisplay({ kind: "unavailable", revision: current });
            return;
        }
      });
    };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    return (): void => {
      generation++;
      pending?.abort();
      clearTimeout(timeout);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
    };
  }, [setHidden, navigate]);
  return display;
}
