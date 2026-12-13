import type { HarnessAuthAction, HarnessAuthState } from "@tangow/contracts";
import { CLAUDE_CODE_PROVIDER, claudeCodeChoices } from "@tangow/contracts";
import { useEffect, useRef, useState } from "react";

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

function useHarnessStatus(userId: string | undefined, call: HarnessCall, reload?: unknown) {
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
  }, [call, userId, reload]);
  return { state, setState, error, setError };
}

/** Asks again whenever `reload` changes. */
export function useHarnessSignedIn(userId: string, call: HarnessCall, reload?: unknown) {
  return useHarnessSignIn(userId, call, reload).signedIn;
}

/** Whether the CLI is signed in (undefined until known), and whether a sign-in made here expired. */
export function useHarnessSignIn(userId: string, call: HarnessCall, reload?: unknown) {
  const { state, error } = useHarnessStatus(userId, call, reload);
  return {
    signedIn: state || error ? state?.status === "connected" : undefined,
    expired: state?.status === "disconnected" && state.expired === true,
  };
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
  // A dropped sign-in falls back to what the server says, so an expired one still reads expired.
  function settle() {
    setState({ status: "disconnected" });
    cached = undefined;
    void call({ action: "status" }).then(setState, () => undefined);
  }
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
      if (input.action === "submit") settle();
    } finally {
      setBusy(false);
    }
  }
  return {
    available: state ? true : error ? false : undefined,
    pending,
    connected,
    /** A sign-in made here no longer works. */
    expired: state?.status === "disconnected" && state.expired === true,
    busy: busy || (!state && !error),
    error,
    code,
    setCode,
    toggle: () => act({ action: !state ? "status" : connected ? "logout" : "begin" }),
    cancel: () => {
      setCode("");
      setError(false);
      settle();
    },
    submit: () => pending && act({ action: "submit", loginId: pending.loginId, code: code.trim() }),
  };
}

/** A saved login still needs an explicit Continue. A login started here advances on either callback or code. */
export function useOnboardingClaude(
  userId: string | undefined,
  call: HarnessCall,
  open: (url: string) => void,
  setDefault: (model: { provider: string; modelId: string }) => Promise<unknown>,
  onDone: () => void,
) {
  const auth = useHarnessAuth(userId, call, open);
  const [pickedOther, setPickedOther] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const started = useRef(false);
  const selected = auth.available === true && !pickedOther;

  async function save() {
    setFailed(false);
    setSaving(true);
    try {
      await setDefault({
        provider: CLAUDE_CODE_PROVIDER,
        modelId: claudeCodeChoices.models.defaultModel,
      });
      onDone();
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    if (auth.pending) started.current = true;
    if (!selected || !auth.connected || !started.current) return;
    started.current = false;
    void save();
  }, [selected, auth.connected, auth.pending]);

  function cancel() {
    started.current = false;
    setFailed(false);
    if (auth.available && !auth.connected) auth.cancel();
  }

  const busy = auth.busy || saving;
  const disabled = busy || Boolean(auth.pending && !auth.code.trim());
  return {
    available: auth.available,
    pending: auth.pending,
    connected: auth.connected,
    code: auth.code,
    setCode: auth.setCode,
    selected,
    saving,
    disabled,
    busy,
    error: selected && (auth.error || failed),
    cancel,
    select(provider: string) {
      if (selected) cancel();
      setPickedOther(provider !== CLAUDE_CODE_PROVIDER);
    },
    proceed() {
      if (!selected || disabled) return;
      if (auth.connected) return void save();
      started.current = true;
      if (auth.pending) void auth.submit();
      else void auth.toggle();
    },
  };
}
