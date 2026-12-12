import type { HarnessAuthAction, HarnessAuthState } from "@tangow/contracts";
import { useEffect, useState } from "react";

/** The CLI may complete via its local browser callback or request a pasted code. */
export function useHarnessAuth(
  call: (input: HarnessAuthAction) => Promise<HarnessAuthState>,
  open: (url: string) => void,
) {
  const [state, setState] = useState<HarnessAuthState>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [code, setCode] = useState("");
  const pending = state?.status === "pending" ? state : null;
  const connected = state?.status === "connected";
  useEffect(() => {
    let active = true;
    call({ action: "status" }).then(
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
  }, [call]);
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
