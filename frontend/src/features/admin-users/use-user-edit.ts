import { useEffect, useRef, useState } from "react";
import { prepareAction } from "./action-api";
import { updateUser } from "./edit-api";
import { fetchTarget } from "./target-api";
import { checkUserInput } from "./create-input";
import type { EditInput, EditErrors } from "./edit-api";
import type { ListedUser } from "./types";
export type EditPhase =
  | "loading"
  | "load-error"
  | "ready"
  | "submitting"
  | "conflict"
  | "token-rejected"
  | "unknown"
  | "compare"
  | "current"
  | "not-found"
  | "missing"
  | "expired"
  | "unavailable";
export interface EditState {
  readonly phase: EditPhase;
  readonly target: ListedUser | undefined;
  readonly input: EditInput;
  readonly fields: EditErrors;
  readonly feedback: number;
  readonly notice: string | undefined;
}
export interface EditController {
  readonly state: EditState;
  readonly change: (field: keyof EditInput, value: string) => void;
  readonly submit: () => Promise<void>;
  readonly reload: (mode: "form" | "compare" | "current") => void;
  readonly choose: (keep: boolean) => void;
  readonly retry: () => void;
}
export function useUserEdit(
  id: string,
  onUpdated: (user: ListedUser) => void,
): EditController {
  const [state, setState] = useState<EditState>({
    phase: "loading",
    target: undefined,
    input: { userId: "", displayName: "" },
    fields: {},
    feedback: 0,
    notice: undefined,
  });
  const [revision, setRevision] = useState(0);
  const generation = useRef(0);
  const pending = useRef<AbortController | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const proof = useRef<{ token: string; expiresAt: number } | undefined>(
    undefined,
  );
  const locked = useRef(true);
  const mode = useRef<"form" | "compare" | "current">("form");
  const reload = (next: "form" | "compare" | "current"): void => {
    if (state.phase === "submitting") {
      return;
    }
    mode.current = next;
    generation.current++;
    pending.current?.abort();
    proof.current = undefined;
    locked.current = true;
    setState((v) => ({
      ...v,
      phase: "loading",
      fields: {},
      notice: undefined,
    }));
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
      proof.current = undefined;
      locked.current = true;
      clearTimeout(timer.current);
    };
    const hide = (): void => {
      invalidate();
      setState((v) => ({
        ...v,
        phase: "loading",
        target: undefined,
        input: { userId: "", displayName: "" },
      }));
    };
    window.addEventListener("pagehide", hide);
    timer.current = setTimeout(() => {
      if (current === generation.current) {
        invalidate();
        setState((v) => ({ ...v, phase: "load-error" }));
      }
    }, 15000);
    void (async (): Promise<void> => {
      const result = await fetchTarget(id, controller.signal);
      if (current !== generation.current) {
        return;
      }
      if (result.kind !== "found") {
        clearTimeout(timer.current);
        setState((v) => ({ ...v, phase: result.kind }));
        return;
      }
      if (requested === "current") {
        clearTimeout(timer.current);
        setState((v) => ({ ...v, target: result.user, phase: "current" }));
        return;
      }
      const prepared = await prepareAction(controller.signal);
      if (current !== generation.current) {
        return;
      }
      clearTimeout(timer.current);
      if (prepared.kind !== "prepared") {
        setState((v) => ({ ...v, phase: prepared.kind }));
        return;
      }
      proof.current = { token: prepared.token, expiresAt: prepared.expiresAt };
      locked.current = requested !== "form";
      setState((v) => ({
        ...v,
        target: result.user,
        input:
          requested === "form"
            ? {
                userId: result.user.userId,
                displayName: result.user.displayName,
              }
            : v.input,
        phase: requested === "form" ? "ready" : "compare",
      }));
    })();
    return (): void => {
      invalidate();
      window.removeEventListener("pagehide", hide);
    };
  }, [id, revision]);
  const change = (field: keyof EditInput, value: string): void => {
    if (!locked.current && state.phase === "ready") {
      setState((v) => ({ ...v, input: { ...v.input, [field]: value } }));
    }
  };
  const choose = (keep: boolean): void => {
    if (state.phase !== "compare" || !state.target) {
      return;
    }
    const target = state.target;
    locked.current = false;
    setState((v) => ({
      ...v,
      phase: "ready",
      fields: {},
      notice: undefined,
      input: keep
        ? v.input
        : { userId: target.userId, displayName: target.displayName },
    }));
  };
  const submit = async (): Promise<void> => {
    if (locked.current || state.phase !== "ready" || !state.target) {
      return;
    }
    locked.current = true;
    const fields = checkUserInput(state.input);
    if (Object.keys(fields).length) {
      locked.current = false;
      setState((v) => ({
        ...v,
        fields,
        feedback: v.feedback + 1,
        notice: undefined,
      }));
      return;
    }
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
    setState((v) => ({
      ...v,
      phase: "submitting",
      fields: {},
      notice: undefined,
    }));
    const result = await Promise.race([
      updateUser(state.target, state.input, token.token, controller.signal),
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
    if (result.kind === "updated") {
      proof.current = undefined;
      onUpdated(result.user);
      return;
    }
    const ready = result.kind === "invalid" || result.kind === "duplicate";
    locked.current = !ready;
    if (!ready) {
      proof.current = undefined;
    }
    setState((v) => ({
      ...v,
      phase: ready ? "ready" : result.kind,
      fields:
        result.kind === "invalid"
          ? result.fields
          : result.kind === "duplicate"
            ? { userId: "format" }
            : {},
      notice:
        result.kind === "duplicate"
          ? "このユーザーIDは既に使用されています。別のIDを入力してください。"
          : result.kind === "invalid" && Object.keys(result.fields).length === 0
            ? "入力内容を確認して、もう一度お試しください。"
            : undefined,
      feedback: v.feedback + 1,
    }));
  };
  const retry = (): void => {
    reload(
      mode.current === "current"
        ? "current"
        : state.target
          ? "compare"
          : "form",
    );
  };
  return { state, change, submit, reload, choose, retry };
}
