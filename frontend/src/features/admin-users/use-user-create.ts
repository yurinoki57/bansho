import { useEffect, useRef, useState } from "react";
import { createUser } from "./create-api";
import { prepareAction } from "./action-api";
import { checkCreateInput } from "./create-input";
import type { CreateInput, CreateErrors, CreateField } from "./create-input";
import type { ListedUser } from "./types";
export type CreatePhase =
  | "preparing"
  | "ready"
  | "submitting"
  | "token-rejected"
  | "unknown"
  | "missing"
  | "expired"
  | "unavailable";
export interface CreateState extends CreateInput {
  readonly phase: CreatePhase;
  readonly fields: CreateErrors;
  readonly notice: string | undefined;
  readonly feedback: number;
  readonly secretRevision: number;
}
export interface CreateController {
  readonly state: CreateState;
  readonly change: (field: CreateField, value: string) => void;
  readonly submit: () => Promise<void>;
  readonly prepare: () => void;
}
export function useUserCreate(
  onCreated: (user: ListedUser) => void,
): CreateController {
  const [state, setState] = useState<CreateState>({
    phase: "preparing",
    userId: "",
    displayName: "",
    password: "",
    fields: {},
    notice: undefined,
    feedback: 0,
    secretRevision: 0,
  });
  const [revision, setRevision] = useState(0);
  const generation = useRef(0);
  const pending = useRef<AbortController | undefined>(undefined);
  const locked = useRef(true);
  const deadline = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const proof = useRef<{ token: string; expiresAt: number } | undefined>(
    undefined,
  );
  const change = (field: CreateField, value: string): void => {
    if (locked.current || state.phase !== "ready") {
      return;
    }
    setState((current) => ({ ...current, [field]: value }));
  };
  const prepare = (): void => {
    if (state.phase === "submitting") {
      return;
    }
    generation.current++;
    pending.current?.abort();
    proof.current = undefined;
    locked.current = true;
    setState((current) => ({
      ...current,
      phase: "preparing",
      password: "",
      secretRevision: current.secretRevision + 1,
      fields: {},
      notice: undefined,
    }));
    setRevision((value) => value + 1);
  };
  useEffect(() => {
    const invalidate = (): void => {
      generation.current++;
      pending.current?.abort();
      proof.current = undefined;
      locked.current = true;
      clearTimeout(deadline.current);
    };
    const hide = (): void => {
      invalidate();
      setState((value) => ({
        ...value,
        password: "",
        phase: "preparing",
        secretRevision: value.secretRevision + 1,
      }));
    };
    window.addEventListener("pagehide", hide);
    const current = ++generation.current;
    const controller = new AbortController();
    pending.current = controller;
    locked.current = true;
    const timeout = setTimeout(() => {
      if (current !== generation.current) {
        return;
      }
      generation.current++;
      controller.abort();
      proof.current = undefined;
      setState((value) => ({
        ...value,
        phase: "unavailable",
        password: "",
        secretRevision: value.secretRevision + 1,
      }));
    }, 15000);
    void prepareAction(controller.signal).then((result) => {
      if (current !== generation.current) {
        return;
      }
      clearTimeout(timeout);
      if (result.kind === "prepared") {
        proof.current = { token: result.token, expiresAt: result.expiresAt };
        locked.current = false;
        setState((value) => ({ ...value, phase: "ready" }));
      } else {
        proof.current = undefined;
        setState((value) => ({
          ...value,
          phase: result.kind,
          password: "",
          secretRevision: value.secretRevision + 1,
        }));
      }
    });
    return (): void => {
      invalidate();
      controller.abort();
      clearTimeout(timeout);
      window.removeEventListener("pagehide", hide);
    };
  }, [revision]);
  const submit = async (): Promise<void> => {
    if (locked.current || state.phase !== "ready") {
      return;
    }
    locked.current = true;
    const fields = checkCreateInput(state);
    if (Object.keys(fields).length > 0) {
      locked.current = false;
      setState((value) => ({
        ...value,
        fields,
        notice: undefined,
        password: "",
        feedback: value.feedback + 1,
        secretRevision: value.secretRevision + 1,
      }));
      return;
    }
    const token = proof.current;
    if (!token || token.expiresAt <= Date.now()) {
      proof.current = undefined;
      setState((value) => ({
        ...value,
        phase: "token-rejected",
        password: "",
        fields: {},
        notice: undefined,
        feedback: value.feedback + 1,
        secretRevision: value.secretRevision + 1,
      }));
      return;
    }
    const input: CreateInput = {
      userId: state.userId,
      displayName: state.displayName,
      password: state.password,
    };
    const current = ++generation.current;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setState((value) => ({
      ...value,
      phase: "submitting",
      fields: {},
      notice: undefined,
    }));
    const result = await Promise.race([
      createUser(input, token.token, controller.signal),
      new Promise<{ kind: "unknown" }>((resolve) => {
        deadline.current = setTimeout(() => {
          controller.abort();
          resolve({ kind: "unknown" });
        }, 15000);
      }),
    ]);
    clearTimeout(deadline.current);
    if (current !== generation.current) {
      return;
    }
    if (result.kind === "created") {
      proof.current = undefined;
      setState((value) => ({
        ...value,
        password: "",
        secretRevision: value.secretRevision + 1,
      }));
      onCreated(result.user);
      return;
    }
    const ready = result.kind === "invalid" || result.kind === "duplicate";
    if (!ready) {
      proof.current = undefined;
    }
    locked.current = !ready;
    setState((value) => ({
      ...value,
      phase: ready ? "ready" : result.kind,
      password: "",
      secretRevision: value.secretRevision + 1,
      feedback: value.feedback + 1,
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
    }));
  };
  return { state, change, submit, prepare };
}
