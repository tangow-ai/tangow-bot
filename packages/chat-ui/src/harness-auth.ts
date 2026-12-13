import type { HarnessAuthAction, HarnessAuthState } from "@tangow/contracts";
import { useEffect, useState } from "react";

type HarnessCall = (input: HarnessAuthAction) => Promise<HarnessAuthState>;

// A status check starts a CLI. Share even the in-flight call across the row and its picker.
const FRESH_MS = 30_000;
let cached: { userId: string; until: number; status: Promise<HarnessAuthState> } | undefined;

function readStatus(userId: string, call: HarnessCall) {
  if (cached?.userId === userId && cached.until > Date.now()) return cached.status;
  const status = call({ action: "status" });
  cached = { userId, until: Date.now() + FRESH_MS, status };
  return status;
}

function useHarnessStatus(userId: string | undefined, call: HarnessCall) {
  const [state, setState] = useState<HarnessAuthState>();
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!userId) return;
    let active = true;
    readStatus(userId, call).then(
      (s) => {
        if (active) setState(s);
      },
      () => {
        if (active) setError(true);
      },
    );
    return () => {
      active = false;
    };
  }, [call, userId]);
  return { state, setState, error, setError };
}

export function useHarnessSignedIn(userId: string, call: HarnessCall) {
  const { state, error } = useHarnessStatus(userId, call);
  return state || error ? state?.status === "connected" : undefined;
}

/** The CLI may complete via its local browser callback or request a pasted code. */
export function useHarnessAuth(
  userId: string | undefined,
  call: HarnessCall,
  open: (url: string) => void,
) {
  const { state, setState, error, setError } = useHarnessStatus(userId, call);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const pending = state?.status === "pending" ? state : null;
  const connected = state?.status === "connected";
  useEffect(() => {
    if (!pending) return;
    const { loginId } = pending;
    return () => {
      void call({ action: "cancel", loginId }).catch(() => {});
    };
  }, [call, pending]);
  useEffect(() => {
    if (!pending || busy) return;
    let active = true;
    const timer = setInterval(() => {
      void call({ action: "status", loginId: pending.loginId }).then(
        (s) => {
          if (!active || s.status === "pending") return;
          cached = undefined;
          setState(s);
          setError(s.status !== "connected");
          setCode("");
        },
        () => {
          if (active) setError(true);
        },
      );
    }, 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [call, pending, busy]);
  async function act(input: HarnessAuthAction) {
    setBusy(true);
    setError(false);
    setCode("");
    try {
      const next = await call(input);
      cached = undefined;
      setState(next);
      if (next.status === "pending") open(next.verificationUri);
    } catch {
      setError(true);
      if (input.action === "submit") setState({ status: "disconnected" });
    } finally {
      setBusy(false);
    }
  }
  return {
    pending,
    connected,
    busy: busy || (!state && !error),
    error,
    code,
    setCode,
    toggle: () => act({ action: !state ? "status" : connected ? "logout" : "begin" }),
    cancel: () => {
      setCode("");
      setError(false);
      setState({ status: "disconnected" });
    },
    submit: () => pending && act({ action: "submit", loginId: pending.loginId, code: code.trim() }),
  };
}
