import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useHarnessAuth } from "@tangow/chat-ui/harness-auth";
import type { VoiceCatalogEntry, VoiceCredential } from "@tangow/contracts";
import { CLAUDE_CODE_PROVIDER } from "@tangow/contracts";
import type { MissingModelAccount } from "@tangow/core";
import { connectedFirst } from "@tangow/core";
import { Button, Field, FieldLabel, Input } from "@tangow/ui-web";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { VoiceProviderUses } from "../components/VoiceProviderUses";
import { harnessAuth, rpc } from "../lib/rpc";
import { ModelDetail } from "./model-settings/model-detail";
import { useModelSettings } from "./model-settings/use-model-settings";

type ProviderRow = "claude" | `model:${string}` | `voice:${string}`;

/** A provider pushed over the list at phone width: `key` names the row that opened it. */
export type ProviderDetail = { key: ProviderRow; title: string };

/** The row a model's missing account opens: the Claude sign-in, else its provider. */
export function providerDetailOf(
  { provider, name }: MissingModelAccount,
  unnamed: string,
): ProviderDetail {
  return {
    key: provider === CLAUDE_CODE_PROVIDER ? "claude" : `model:${provider}`,
    title: name ?? unnamed,
  };
}

function splitRow(row?: ProviderRow): ["claude" | "model" | "voice", string?] {
  if (!row) return ["model"];
  if (row === "claude") return ["claude"];
  return row.startsWith("voice:") ? ["voice", row.slice(6)] : ["model", row.slice(6)];
}

/**
 * Model and voice keys belong to the account: the same keys serve every space.
 * When `stacked` (phone width) the list and the chosen provider are separate pages,
 * and the caller owns which one shows through `detailOpen`.
 */
export function ProvidersSettings({
  onBusyChange,
  initialRow,
  stacked = false,
  detailOpen = false,
  onOpenDetail,
  onConnected,
}: {
  onBusyChange?: (busy: boolean) => void;
  initialRow?: ProviderRow;
  stacked?: boolean;
  detailOpen?: boolean;
  onOpenDetail?: (detail: ProviderDetail) => void;
  /** The person just connected this subscription or voice key here. */
  onConnected?: () => void;
}) {
  const { t } = useLingui();
  const rootRef = useRef<HTMLDivElement>(null);
  const [initialKind, initialId] = splitRow(initialRow);
  const settings = useModelSettings(initialKind === "model" ? initialId : undefined, onConnected);
  const { providerQuery, setProviderQuery, filteredGroups, provider, chooseProvider } = settings;
  const auth = useHarnessAuth(settings.me?.userId, harnessAuth, (url) =>
    window.open(url, "_blank", "noopener,noreferrer"),
  );
  const apiKeyId = useId();
  const [kind, setKind] = useState(initialKind);
  const [voiceCatalog, setVoiceCatalog] = useState<VoiceCatalogEntry[]>([]);
  const [voiceCredentials, setVoiceCredentials] = useState<VoiceCredential[]>([]);
  const [voiceProvider, setVoiceProvider] = useState(
    initialKind === "voice" ? initialId : undefined,
  );
  const [apiKey, setApiKey] = useState("");
  const [pending, setPending] = useState<"connect" | "disconnect" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const busy = pending !== null;

  useLayoutEffect(() => {
    if (stacked && rootRef.current) rootRef.current.scrollTop = 0;
  }, [stacked, detailOpen]);

  useEffect(() => {
    return () => onBusyChange?.(false);
  }, [onBusyChange]);

  function markPending(next: "connect" | "disconnect" | null) {
    setPending(next);
    onBusyChange?.(next !== null);
  }

  async function refreshVoice() {
    const [nextCatalog, nextCredentials] = await Promise.all([
      rpc.voice.catalog(),
      rpc.voice.credentials(),
    ]);
    setVoiceCatalog(nextCatalog);
    setVoiceCredentials(nextCredentials);
  }

  useEffect(() => {
    void refreshVoice().catch((err: unknown) =>
      setError(err instanceof Error ? err.message : t`Could not load voice settings`),
    );
  }, []);

  const query = providerQuery.trim().toLowerCase();
  const claudeTitle = t`Claude subscription`;
  const showClaude =
    settings.me &&
    [claudeTitle, "Claude Code", "Anthropic"].some((name) => name.toLowerCase().includes(query));
  const filteredVoice = query
    ? voiceCatalog.filter((entry) => [entry.id, entry.name].join(" ").toLowerCase().includes(query))
    : voiceCatalog;
  const selectedVoice = voiceCatalog.find((entry) => entry.id === voiceProvider);
  const voiceCredential = voiceCredentials.find((entry) => entry.provider === voiceProvider);

  async function connectKey() {
    if (!selectedVoice || !apiKey.trim()) return;
    setError(null);
    setNotice(null);
    markPending("connect");
    try {
      await rpc.voice.connect({ provider: selectedVoice.id, apiKey: apiKey.trim() });
      setApiKey("");
      await refreshVoice();
      setNotice(t`Connected ${selectedVoice.name}.`);
      onConnected?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : t`Could not connect this voice provider`);
    } finally {
      markPending(null);
    }
  }

  async function disconnectProvider() {
    if (!voiceCredential) return;
    setError(null);
    setNotice(null);
    markPending("disconnect");
    try {
      await rpc.voice.disconnect({ provider: voiceCredential.provider });
      setApiKey("");
      await refreshVoice();
    } catch (err) {
      setError(err instanceof Error ? err.message : t`Could not disconnect this voice provider`);
    } finally {
      markPending(null);
    }
  }

  const rowClass = (selected: boolean) =>
    `flex w-full items-center gap-3 border-b border-border px-3.5 py-3 text-start transition-colors last:border-0 disabled:pointer-events-none disabled:opacity-50 ${
      selected && !stacked ? "bg-sidebar-accent" : "hover:bg-sidebar-accent/60"
    }`;

  return (
    <div
      ref={rootRef}
      data-testid="providers-settings"
      className="rk-scroll flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-6 py-6 sm:px-8 md:flex-row md:overflow-hidden"
    >
      <div
        hidden={stacked && detailOpen}
        className="flex shrink-0 flex-col md:min-h-0 md:w-[310px]"
      >
        <label className="sr-only" htmlFor="model-provider-search">
          <Trans>Search connections</Trans>
        </label>
        <Input
          id="model-provider-search"
          value={providerQuery}
          onChange={(event) => setProviderQuery(event.target.value)}
          placeholder={t`Search connections`}
          className="h-10 rounded-xl px-3.5"
        />
        <div className="rk-scroll mt-3 flex flex-col gap-3 md:min-h-0 md:flex-1 md:overflow-y-auto">
          <section aria-label={t`Models`}>
            <div className="mb-2 text-[13.5px] text-muted-foreground">
              <Trans>Models</Trans>
            </div>
            <div className="rk-scroll rounded-card bg-group shadow-group md:max-h-64 md:overflow-y-auto">
              {showClaude ? (
                <button
                  type="button"
                  data-opens="claude"
                  disabled={busy}
                  onClick={() => {
                    settings.cancelOAuthAttempt();
                    setKind("claude");
                    onOpenDetail?.({ key: "claude", title: claudeTitle });
                  }}
                  className={rowClass(kind === "claude")}
                >
                  <span className="min-w-0 flex-1 text-row-name text-foreground">
                    {claudeTitle}
                  </span>
                  {auth.connected ? (
                    <span className="text-meta text-success">
                      <Trans>Connected</Trans>
                    </span>
                  ) : auth.expired ? (
                    <span className="text-meta text-destructive">
                      <Trans>Reconnect</Trans>
                    </span>
                  ) : null}
                </button>
              ) : null}
              {filteredGroups.map((group) => (
                <button
                  key={group.id}
                  type="button"
                  data-opens={`model:${group.id}`}
                  disabled={busy}
                  onClick={() => {
                    setKind("model");
                    chooseProvider(group.id);
                    onOpenDetail?.({ key: `model:${group.id}`, title: group.name });
                  }}
                  className={rowClass(kind === "model" && group.id === provider)}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-row-name text-foreground">
                      {group.name}
                    </span>
                    {group.id !== "anthropic" ? (
                      <span className="block text-row-status text-muted-foreground">
                        <Plural value={group.entries.length} one="# model" other="# models" />
                      </span>
                    ) : null}
                  </span>
                  {group.needsReconnect ? (
                    <span className="text-meta text-destructive">
                      <Trans>Reconnect</Trans>
                    </span>
                  ) : group.connected ? (
                    <span className="text-meta text-success">
                      <Trans>Connected</Trans>
                    </span>
                  ) : null}
                </button>
              ))}
              {!showClaude && !filteredGroups.length ? (
                <p className="px-3.5 py-4 text-[13px] text-muted-foreground">
                  <Trans>No connections found.</Trans>
                </p>
              ) : null}
            </div>
          </section>
          {filteredVoice.length ? (
            <section aria-label={t`Voice`}>
              <div className="mb-2 text-[13.5px] text-muted-foreground">
                <Trans>Voice</Trans>
              </div>
              <div className="rounded-card bg-group shadow-group">
                {connectedFirst(filteredVoice, voiceCredentials).map((entry) => {
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      data-opens={`voice:${entry.id}`}
                      disabled={busy}
                      onClick={() => {
                        settings.cancelOAuthAttempt();
                        setKind("voice");
                        setVoiceProvider(entry.id);
                        setApiKey("");
                        setError(null);
                        setNotice(null);
                        onOpenDetail?.({ key: `voice:${entry.id}`, title: entry.name });
                      }}
                      className={rowClass(kind === "voice" && entry.id === voiceProvider)}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-row-name text-foreground">
                          {entry.name}
                        </span>
                        <span className="block text-row-status text-muted-foreground">
                          <VoiceProviderUses entry={entry} />
                        </span>
                      </span>
                      {entry.connected ? (
                        <span className="text-meta text-success">
                          <Trans>Connected</Trans>
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}
        </div>
      </div>

      {stacked && !detailOpen ? null : kind === "claude" ? (
        <ClaudeSignIn auth={auth} />
      ) : kind === "model" ? (
        <ModelDetail settings={settings} />
      ) : (
        <div className="rk-scroll min-w-0 md:min-h-0 md:flex-1 md:overflow-y-auto">
          {error ? <p className="mb-4 text-sm text-destructive">{error}</p> : null}
          {notice ? <p className="mb-4 text-sm text-success">{notice}</p> : null}
          {selectedVoice ? (
            <>
              <Field>
                <FieldLabel htmlFor={apiKeyId}>
                  <Trans>API key</Trans>
                </FieldLabel>
                <Input
                  id={apiKeyId}
                  type="password"
                  autoComplete="new-password"
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  placeholder={voiceCredential ? t`Paste a replacement key` : t`Paste your API key`}
                />
              </Field>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  disabled={busy || apiKey.trim().length < 8}
                  onClick={() => void connectKey()}
                >
                  {pending === "connect" ? (
                    <Trans>Connecting…</Trans>
                  ) : voiceCredential ? (
                    <Trans>Replace key</Trans>
                  ) : (
                    <Trans>Connect</Trans>
                  )}
                </Button>
                {voiceCredential ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void disconnectProvider()}
                  >
                    {pending === "disconnect" ? (
                      <Trans>Disconnecting…</Trans>
                    ) : (
                      <Trans>Disconnect</Trans>
                    )}
                  </Button>
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}

function ClaudeSignIn({ auth }: { auth: ReturnType<typeof useHarnessAuth> }) {
  const { t } = useLingui();
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-row-name md:flex-1 md:self-start">
      <span>Claude Code</span>
      {auth.pending ? (
        <>
          <a
            href={auth.pending.verificationUri}
            target="_blank"
            rel="noreferrer"
            className="underline"
          >
            claude.ai
          </a>
          <form
            className="flex w-full items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void auth.submit();
            }}
          >
            <Input
              type="password"
              autoComplete="off"
              aria-label={t`Authorization code`}
              placeholder={t`Authorization code`}
              value={auth.code}
              onChange={(event) => auth.setCode(event.target.value)}
            />
            <Button type="submit" size="sm" disabled={auth.busy || !auth.code.trim()}>
              <Trans>Submit</Trans>
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={auth.cancel}>
              <Trans>Cancel</Trans>
            </Button>
          </form>
        </>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={auth.busy}
          onClick={() => void auth.toggle()}
        >
          {auth.connected ? <Trans>Disconnect</Trans> : <Trans>Sign in</Trans>}
        </Button>
      )}
      {auth.error ? (
        <span role="alert" className="w-full text-destructive">
          <Trans>Try again</Trans>
        </span>
      ) : null}
    </div>
  );
}
