import { Trans, useLingui } from "@lingui/react/macro";
import type { ComputerListItem, ComputerUpdateAllResult } from "@tangow/contracts";
import { parseBrowserProxy } from "@tangow/contracts";
import { Button, Input, SettingRow } from "@tangow/ui-web";
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { LoadingState } from "../components/ai/primitives";
import { ComputerMaintenanceActions } from "../components/ComputerMaintenanceActions";
import { computerUpdates } from "../lib/computer-updates";
import { rpc } from "../lib/rpc";

export function ComputerSettingsPanel({
  onUpdateAvailableChange,
}: {
  onUpdateAvailableChange: (available: boolean) => void;
}) {
  const { t } = useLingui();
  const [computers, setComputers] = useState<ComputerListItem[] | null>(null);
  const [error, setError] = useState<"load" | "update" | null>(null);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ComputerUpdateAllResult | null>(null);
  const { updates } = useSyncExternalStore(computerUpdates.subscribe, computerUpdates.getSnapshot);
  const activeUpdates = updates
    .filter((item) => item.status !== "failed" && item.status !== "completed")
    .map((item) => item.id)
    .join();

  async function refresh() {
    setError(null);
    try {
      const items = await rpc.computer.list();
      setComputers(items);
      onUpdateAvailableChange(items.some((item) => item.status.updateAvailable));
    } catch {
      setError("load");
    }
  }

  useEffect(() => {
    void refresh();
  }, [activeUpdates]);

  async function updateAll() {
    setPending(true);
    setError(null);
    setResult(null);
    try {
      const next = await rpc.computer.updateAll();
      setResult(next);
      await computerUpdates.refresh(next.queued);
      await refresh();
    } catch {
      setError("update");
    } finally {
      setPending(false);
    }
  }

  return (
    <div data-testid="computer-settings" className="flex flex-col gap-4">
      {computers?.some((item) => item.status.updateAvailable) ? (
        <Button
          className="self-start"
          disabled={pending || !computers?.some((item) => item.status.canUpdate)}
          onClick={() => void updateAll()}
        >
          {pending ? <Trans>Updating…</Trans> : <Trans>Update all computers</Trans>}
        </Button>
      ) : null}
      {result ? (
        <div
          data-testid="computer-update-result"
          role="status"
          className="text-meta text-muted-foreground"
        >
          <p>{t`Updates queued: ${result.queued.length}`}</p>
          {result.skipped.map((item) => (
            <p key={item.botId}>
              {item.name}
              {" · "}
              {item.reason === "busy"
                ? t`Busy. Try again when idle.`
                : item.reason === "unsupported"
                  ? t`Updates are unavailable on this device`
                  : t`Could not update computer`}
            </p>
          ))}
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="flex items-center gap-2 text-meta text-destructive">
          {error === "load" ? (
            <Trans>Could not load computers</Trans>
          ) : (
            <Trans>Could not update computers</Trans>
          )}
          <Button variant="link" onClick={() => void refresh()}>
            <Trans>Retry</Trans>
          </Button>
        </div>
      ) : null}
      {!computers && !error ? <LoadingState /> : null}
      {computers?.length === 0 ? (
        <p className="text-meta text-muted-foreground">
          <Trans>No computers</Trans>
        </p>
      ) : null}
      {computers?.length ? (
        <div className="overflow-hidden rounded-card bg-group shadow-group">
          {computers.map((item) => (
            <section
              key={item.botId}
              className="flex flex-col gap-3 border-b border-border px-3.5 py-3 last:border-b-0"
              data-testid="computer-settings-row"
            >
              <SettingRow
                label={item.status.mode === "team" ? t`Team Computer` : t`Private Computer`}
                subline={t`Bots: ${item.bots.map((bot) => bot.name).join(", ")}`}
                className="p-0"
              />
              {item.status.controlHolder === "user" ? (
                <p className="text-meta text-muted-foreground">
                  <Trans>You have control</Trans>
                </p>
              ) : item.status.busyBotName ? (
                <p className="text-meta text-muted-foreground">{t`${item.status.busyBotName} is using it`}</p>
              ) : null}
              <BrowserProxyRow botId={item.botId} saved={item.browserProxy} />
              <ComputerMaintenanceActions
                botId={item.botId}
                computer={item.status}
                onChanged={refresh}
                disabled={pending}
              />
            </section>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Saves on blur or Enter. The proxy reaches Chrome when the computer next starts. */
function BrowserProxyRow({ botId, saved }: { botId: string; saved: string | null }) {
  const { t } = useLingui();
  const inputId = useId();
  const [current, setCurrent] = useState(saved);
  const [value, setValue] = useState(saved ?? "");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<"invalid" | "failed" | "applied" | null>(null);

  useEffect(() => {
    setCurrent(saved);
    setValue(saved ?? "");
  }, [saved]);

  async function commit() {
    const text = value.trim();
    const browserProxy = text ? parseBrowserProxy(text) : null;
    if (text && browserProxy === null) {
      setMessage("invalid");
      return;
    }
    if (browserProxy === current) {
      setValue(current ?? "");
      return;
    }
    setPending(true);
    setMessage(null);
    try {
      const next = await rpc.computer.setBrowserProxy({ botId, browserProxy });
      setCurrent(next.browserProxy);
      setValue(next.browserProxy ?? "");
      setMessage("applied");
    } catch {
      setValue(current ?? "");
      setMessage("failed");
    } finally {
      setPending(false);
    }
  }

  return (
    <div>
      <div className="flex min-h-9 items-center justify-between gap-4">
        <label htmlFor={inputId} className="shrink-0 text-row-name text-foreground">
          <Trans>Browser proxy</Trans>
        </label>
        <Input
          id={inputId}
          data-testid="computer-browser-proxy-input"
          value={value}
          placeholder="socks5://host:port"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          disabled={pending}
          onChange={(event) => {
            setValue(event.target.value);
            setMessage(null);
          }}
          onBlur={() => void commit()}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
          className="min-w-0 max-w-65"
        />
      </div>
      {message === "applied" ? (
        <p role="status" className="mt-2 text-meta text-muted-foreground">
          <Trans>Applies the next time the computer starts</Trans>
        </p>
      ) : message ? (
        <p role="alert" className="mt-2 text-[12.5px] text-destructive">
          {message === "invalid"
            ? t`Use socks5://, http:// or https:// with a host and port, without a username or password`
            : t`Could not save proxy`}
        </p>
      ) : null}
    </div>
  );
}
