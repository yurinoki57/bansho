import { useCallback, useEffect, useRef, useState } from "react";
import { fetchUsers } from "./api";
import type { UserListState } from "./types";
export interface UserListControl {
  readonly state: UserListState;
  readonly retry: () => void;
}
export function useUserList(): UserListControl {
  const [state, setState] = useState<UserListState>({ kind: "loading" });
  const [revision, setRevision] = useState(0);
  const generation = useRef(0);
  const pending = useRef<AbortController | undefined>(undefined);
  const retry = useCallback((): void => {
    generation.current++;
    pending.current?.abort();
    setState((current) => ({
      kind: current.kind === "unavailable" ? "checking" : "loading",
    }));
    setRevision((value) => value + 1);
  }, []);
  useEffect(() => {
    let cancelled = false;
    const current = ++generation.current;
    const controller = new AbortController();
    pending.current = controller;
    const timeout = setTimeout(() => {
      if (cancelled || current !== generation.current) {
        return;
      }
      generation.current++;
      controller.abort();
      setState({ kind: "unavailable" });
    }, 15000);
    void fetchUsers(controller.signal).then((result) => {
      if (cancelled || current !== generation.current) {
        return;
      }
      clearTimeout(timeout);
      switch (result.kind) {
        case "listed":
          setState({ kind: "ready", users: result.users });
          return;
        case "missing":
        case "expired":
        case "unavailable":
          setState({ kind: result.kind });
          return;
        case "rejected":
          setState({ kind: "unavailable" });
          return;
        case "network-failure":
        case "invalid-response":
        case "aborted":
          setState({ kind: "failed" });
          return;
      }
    });
    return (): void => {
      cancelled = true;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [revision]);
  return { state, retry };
}
