import { useEffect, useRef, useState } from "react";
import { prepareAction } from "./action-api";
import { requestAccess, type Access } from "./access-api";
interface Form {
  readonly kind: "edit" | "check" | "saving" | "conflict";
  readonly current: Access;
  readonly draft: Access;
  readonly token: string;
}
type State =
  | Form
  | {
      readonly kind:
        | "loading"
        | "failed"
        | "unknown"
        | "missing"
        | "expired"
        | "not-found"
        | "token"
        | "unavailable";
    };
interface Controller {
  readonly state: State;
  readonly retry: () => void;
  readonly change: (draft: Access) => void;
  readonly confirm: (check: boolean) => void;
  readonly save: () => void;
}
function isAborted(signal: AbortSignal): boolean {
  return signal.aborted;
}
export function useAppAccess(id: string, onSaved: () => void): Controller {
  const [state, set] = useState<State>({ kind: "loading" });
  const [attempt, reload] = useState(0);
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    const signal = controller.signal;
    const aborted = (): boolean => signal.aborted;
    void (async (): Promise<void> => {
      const result = await requestAccess(id, signal);
      if (aborted()) {
        return;
      }
      if (result.kind !== "ok") {
        set({ kind: result.kind === "conflict" ? "failed" : result.kind });
        return;
      }
      const token = await prepareAction(signal);
      if (signal.aborted) {
        return;
      }
      if (token.kind !== "prepared") {
        set({ kind: token.kind });
        return;
      }
      set({
        kind: "edit",
        current: result.value,
        draft: result.value,
        token: token.token,
      });
    })();
    return (): void => {
      controller.abort();
      active.current?.abort();
    };
  }, [id, attempt]);
  async function save(): Promise<void> {
    if (state.kind !== "check" || active.current === null) {
      return;
    }
    const controller = active.current;
    active.current = null;
    set({ ...state, kind: "saving" });
    const result = await requestAccess(id, controller.signal, state);
    if (isAborted(controller.signal)) {
      return;
    }
    if (result.kind === "ok") {
      onSaved();
      return;
    }
    if (result.kind === "conflict") {
      const next = await requestAccess(id, controller.signal);
      if (controller.signal.aborted) {
        return;
      }
      if (next.kind === "ok") {
        set({ ...state, kind: "conflict", current: next.value });
        return;
      }
      set({ kind: next.kind === "conflict" ? "failed" : next.kind });
      return;
    }
    set({ kind: result.kind });
  }
  return {
    state,
    retry: (): void => {
      set({ kind: "loading" });
      reload((x) => x + 1);
    },
    change: (draft): void => {
      if (state.kind === "edit") {
        set({ ...state, draft });
      }
    },
    confirm: (check): void => {
      if (state.kind === "edit" || state.kind === "check") {
        set({ ...state, kind: check ? "check" : "edit" });
      }
    },
    save: (): void => {
      void save();
    },
  };
}
