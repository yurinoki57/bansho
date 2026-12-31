import { useCallback, useEffect, useRef, useState } from "react";
import { read, write } from "./api";
import type { App, Edit, Issue, Snapshot } from "./types";
type View =
  | { kind: "delete-failed" }
  | { kind: "loading" }
  | { kind: "list"; snapshot: Snapshot; notice?: string }
  | { kind: "form"; snapshot: Snapshot; target?: App }
  | { kind: "created"; app: App; secret: string }
  | { kind: Issue; notice?: string };
interface Controller {
  view: View;
  busy: boolean;
  failed: boolean;
  confirmation: Edit | undefined;
  load: () => void;
  form: (snapshot: Snapshot, target?: App) => void;
  cancel: (snapshot: Snapshot) => void;
  confirm: (edit?: Edit) => void;
  submit: () => void;
}
export function useApps(): Controller {
  const [view, set] = useState<View>({ kind: "loading" }),
    [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false),
    [confirmation, confirm] = useState<Edit>();
  const active = useRef<AbortController | undefined>(undefined);
  const load = useCallback((notice?: string) => {
    active.current?.abort();
    const c = new AbortController();
    active.current = c;

    void read(c.signal).then((value) => {
      if (!c.signal.aborted) {
        set(
          typeof value === "string"
            ? { kind: value, ...(notice ? { notice } : {}) }
            : { kind: "list", snapshot: value, ...(notice ? { notice } : {}) },
        );
      }
    });
  }, []);
  useEffect(() => {
    load();
    return (): void => {
      active.current?.abort();
    };
  }, [load]);
  const pending = useRef(false);
  function submit(): void {
    if (!confirmation || pending.current) {
      return;
    }
    pending.current = true;
    setBusy(true);
    setFailed(false);
    const c = new AbortController();
    active.current = c;
    void write(confirmation, c.signal).then((result) => {
      if (c.signal.aborted) {
        return;
      }
      pending.current = false;
      setBusy(false);
      confirm(undefined);
      if (result.kind === "saved") {
        set({ kind: "loading" });
        load(
          confirmation.method === "DELETE"
            ? "連携アプリを削除しました。"
            : "変更を保存しました。",
        );
      } else if (result.kind === "created") {
        set(result);
      } else if (result.kind === "failed" && confirmation.method !== "DELETE") {
        setFailed(true);
      } else if (result.kind === "failed") {
        set({ kind: "delete-failed" });
      } else {
        set({ kind: result.kind });
      }
    });
  }
  return {
    view,
    busy,
    failed,
    confirmation,
    confirm,
    submit,
    load: (): void => {
      set({ kind: "loading" });
      setFailed(false);
      load();
    },
    form: (snapshot, target): void => {
      setFailed(false);
      set({ kind: "form", snapshot, ...(target ? { target } : {}) });
    },
    cancel: (snapshot): void => {
      set({ kind: "list", snapshot });
    },
  };
}
