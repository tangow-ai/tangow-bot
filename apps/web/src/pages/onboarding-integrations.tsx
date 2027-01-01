import { Trans, useLingui } from "@lingui/react/macro";
import { Button, FloatingField, Shimmer } from "@tangow/ui-web";
import { Check } from "lucide-react";
import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { failureText } from "../lib/failure-text";
import { connectMcpOauth } from "../lib/mcp-connect";
import { rpc } from "../lib/rpc";
import { OnboardingScreen, PlateScene } from "./onboarding-screen";

type Choice = "direct" | "composio" | "executor";

/** The owner's integrations step, between the model and the first bot. */
export function IntegrationsStep({
  onDone,
  onServerConnected,
}: {
  onDone: () => void;
  onServerConnected: (serverId: string) => void;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState<Choice | null>(null);
  const [endpoint, setEndpoint] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState<ReadonlySet<Choice>>(new Set());

  const rows: { id: Choice; name: string }[] = [
    { id: "direct", name: t`Direct MCP` },
    { id: "composio", name: "Composio" },
    { id: "executor", name: "Executor" },
  ];
  const needsEndpoint = open === "direct" || open === "executor";
  const ready = needsEndpoint ? Boolean(endpoint.trim()) : Boolean(secret.trim());

  // Swapping the list and a form unmounts the focused control. After each commit that
  // changes the view, or ends a connect on the form, focus lands where the next action is.
  const settled = useRef({ open, busy });
  useEffect(() => {
    const before = settled.current;
    settled.current = { open, busy };
    if (busy || (before.open === open && before.busy === busy)) return;
    const target =
      open === null ? "integrations-submit" : open === "composio" ? "api-key" : "server-url";
    // A frame after the commit, once the click that swapped the view is done with focus.
    const id = requestAnimationFrame(() => document.getElementById(target)?.focus());
    return () => cancelAnimationFrame(id);
  }, [open, busy]);

  function back() {
    setOpen(null);
    setEndpoint("");
    setSecret("");
    setError(null);
  }

  async function connect(choice: Choice) {
    setBusy(true);
    setError(null);
    try {
      if (choice === "composio") {
        await rpc.integrationSetup.save({ provider: "composio", apiKey: secret });
      } else {
        const url = endpoint.trim();
        const token = secret.trim();
        const existing = (await rpc.mcp.servers.list()).find((server) => server.endpoint === url);
        const server =
          existing ??
          (await rpc.mcp.servers.create({
            slug: `integration-${crypto.randomUUID().slice(0, 8)}`,
            name: choice === "executor" ? "Executor" : "MCP server",
            transport: "streamable_http",
            endpoint: url,
            ...(token ? { secret: token } : {}),
          }));
        if (existing && token) await rpc.mcp.servers.update({ id: existing.id, secret: token });
        if ((await connectMcpOauth(server.id)) === "cancelled") return;
        onServerConnected(server.id);
      }
      setConnected((current) => new Set([...current, choice]));
      back();
    } catch (err) {
      setError(failureText(err, t`Could not connect`));
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (open === null) onDone();
    else if (ready) void connect(open);
  }

  return (
    <OnboardingScreen
      scroll
      onSubmit={submit}
      title={<Trans>Hand it some tools.</Trans>}
      scene={<PlateScene step="integrations" />}
      status={
        error ??
        (busy ? (
          <Shimmer>
            <Trans>Connecting…</Trans>
          </Shimmer>
        ) : null)
      }
      actions={
        open === null ? (
          <Button id="integrations-submit" type="submit" size="full">
            {connected.size ? <Trans>Continue</Trans> : <Trans>Not now</Trans>}
          </Button>
        ) : (
          <>
            <Button type="submit" size="full" disabled={busy || !ready} aria-busy={busy}>
              <Trans>Connect</Trans>
            </Button>
            <button type="button" className="rk-onboarding-link" disabled={busy} onClick={back}>
              <Trans>Back</Trans>
            </button>
          </>
        )
      }
    >
      {open === null ? (
        <ul className="rk-onboarding-list">
          {rows.map(({ id, name }) => (
            <li key={id}>
              <span>{name}</span>
              {connected.has(id) ? (
                <span className="rk-onboarding-connected">
                  <Check aria-hidden className="size-4" />
                  <Trans>Connected</Trans>
                </span>
              ) : (
                <button type="button" aria-label={t`Connect ${name}`} onClick={() => setOpen(id)}>
                  <Trans>Connect</Trans>
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : open === "composio" ? (
        <FloatingField
          id="api-key"
          label={<Trans>API key</Trans>}
          type="password"
          autoComplete="new-password"
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          action={
            <a
              className="rk-field-action"
              href="https://dashboard.composio.dev"
              target="_blank"
              rel="noreferrer"
            >
              <Trans>Get credentials</Trans>
            </a>
          }
        />
      ) : (
        <>
          <FloatingField
            id="server-url"
            label={<Trans>Server URL</Trans>}
            autoComplete="off"
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
            action={
              open === "executor" ? (
                <a
                  className="rk-field-action"
                  href="https://executor.sh/#get-started"
                  target="_blank"
                  rel="noreferrer"
                >
                  <Trans>Download Executor</Trans>
                </a>
              ) : undefined
            }
          />
          {open === "executor" ? (
            <FloatingField
              id="access-token"
              label={<Trans>Access token</Trans>}
              type="password"
              autoComplete="new-password"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
            />
          ) : null}
        </>
      )}
    </OnboardingScreen>
  );
}
