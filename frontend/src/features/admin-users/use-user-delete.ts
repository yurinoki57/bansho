import { useEffect, useRef, useState } from "react";
import { fetchTarget } from "./target-api";
import { prepareAction } from "./action-api";
import { deleteUser } from "./delete-api";
import type { ListedUser } from "./types";
export type DeletePhase =
  | "loading"
  | "load-error"
  | "ready"
  | "submitting"
  | "conflict"
  | "token-rejected"
  | "unknown"
  | "current"
  | "not-found"
  | "missing"
  | "expired"
  | "unavailable";
export interface DeleteState {
  readonly phase: DeletePhase;
  readonly target: ListedUser | undefined;
  readonly feedback: number;
}
export interface DeleteController {
  readonly state: DeleteState;
  readonly reload: (mode: "confirm" | "current") => void;
  readonly retry: () => void;
  readonly submit: () => Promise<void>;
}
export function useUserDelete(
  id: string,
  onDeleted: (user: ListedUser) => void,
): DeleteController {
  const [state, setState] = useState<DeleteState>({
    phase: "loading",
    target: undefined,
    feedback: 0,
  });
  const [revision, setRevision] = useState(0);
  const generation = useRef(0);
  const pending = useRef<AbortController | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const proof = useRef<{ token: string; expiresAt: number } | undefined>(
    undefined,
  );
  const mode = useRef<"confirm" | "current">("confirm");
  const locked = useRef(true);
  const reload = (next: "confirm" | "current"): void => {
    if (state.phase === "submitting") {
      return;
    }
    mode.current = next;
    generation.current++;
    pending.current?.abort();
    clearTimeout(timer.current);
    proof.current = undefined;
    locked.current = true;
    setState((v) => ({ ...v, phase: "loading" }));
    setRevision((v) => v + 1);
  };
  useEffect(() => {
    const current = ++generation.current;
    const controller = new AbortController();
    pending.current = controller;
    const requested = mode.current;
    locked.current = true;
    const invalidate = (): void => {
      generation.current++;
      controller.abort();
      pending.current?.abort();
      clearTimeout(timer.current);
      proof.current = undefined;
      locked.current = true;
    };
    const hide = (): void => {
      invalidate();
      setState((v) => ({ ...v, phase: "loading", target: undefined }));
    };
    window.addEventListener("pagehide", hide);
    timer.current = setTimeout(() => {
      if (current === generation.current) {
        invalidate();
        setState((v) => ({ ...v, phase: "load-error" }));
      }
    }, 15000);
    void (async (): Promise<void> => {
      const target = await fetchTarget(id, controller.signal);
      if (current !== generation.current) {
        return;
      }
      if (target.kind !== "found") {
        clearTimeout(timer.current);
        setState((v) => ({ ...v, phase: target.kind, target: undefined }));
        return;
      }
      if (requested === "current") {
        clearTimeout(timer.current);
        setState((v) => ({ ...v, phase: "current", target: target.user }));
        return;
      }
      const prepared = await prepareAction(controller.signal);
      if (current !== generation.current) {
        return;
      }
      clearTimeout(timer.current);
      if (prepared.kind !== "prepared") {
        setState((v) => ({ ...v, phase: prepared.kind, target: undefined }));
        return;
      }
      proof.current = { token: prepared.token, expiresAt: prepared.expiresAt };
      locked.current = false;
      setState((v) => ({ ...v, phase: "ready", target: target.user }));
    })();
    return (): void => {
      invalidate();
      window.removeEventListener("pagehide", hide);
    };
  }, [id, revision]);
  const submit = async (): Promise<void> => {
    if (locked.current || state.phase !== "ready" || !state.target) {
      return;
    }
    locked.current = true;
    const target = state.target;
    const token = proof.current;
    if (!token || token.expiresAt <= Date.now()) {
      proof.current = undefined;
      setState((v) => ({
        ...v,
        phase: "token-rejected",
        feedback: v.feedback + 1,
      }));
      return;
    }
    const current = ++generation.current;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setState((v) => ({ ...v, phase: "submitting" }));
    const result = await Promise.race([
      deleteUser(target, token.token, controller.signal),
      new Promise<{ kind: "unknown" }>((resolve) => {
        timer.current = setTimeout(() => {
          controller.abort();
          resolve({ kind: "unknown" });
        }, 15000);
      }),
    ]);
    clearTimeout(timer.current);
    if (current !== generation.current) {
      return;
    }
    proof.current = undefined;
    if (result.kind === "deleted") {
      onDeleted(target);
      return;
    }
    const phase = result.kind;
    setState((v) => ({ ...v, phase, feedback: v.feedback + 1 }));
  };
  const retry = (): void => {
    reload(mode.current);
  };
  return { state, reload, retry, submit };
}
