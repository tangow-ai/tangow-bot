import { i18n } from "@lingui/core";
import { Trans, useLingui } from "@lingui/react/macro";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  SettingRow,
  Skeleton,
} from "@tangow/ui-web";
import { useCallback, useEffect, useRef, useState } from "react";
import { rpc } from "../lib/rpc";
import { SettingsGroup } from "./bot-page/page-kit";

interface ConnectedApp {
  id: string;
  clientName: string | null;
  spaceId: string;
  spaceName: string;
  lastUsedAt: string | null;
  scopes: string[];
}

type Load = { kind: "loading" } | { kind: "failed" } | { kind: "ready"; apps: ConnectedApp[] };

/** Apps this person authorized, each revocable on its own. */
export function ConnectedAppsSettings() {
  const { t } = useLingui();
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [revoking, setRevoking] = useState<ConnectedApp | null>(null);
  const [revokeFailed, setRevokeFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const loadErrorRef = useRef<HTMLParagraphElement>(null);
  const revokeErrorRef = useRef<HTMLParagraphElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const unnamed = t`Unnamed app`;
  const nameOf = (app: ConnectedApp) => app.clientName?.trim() || unnamed;
  /** A conversation is with the primary bot, whatever space the grant is attached to. */
  const configures = (app: ConnectedApp) => app.scopes.includes("tangow:configure");
  const accessOf = (app: ConnectedApp) => {
    const { spaceName } = app;
    return [
      app.scopes.includes("tangow:chat")
        ? t`Read and send messages`
        : app.scopes.includes("tangow:read") && t`Read messages`,
      configures(app) && t`Configure ${spaceName}`,
    ]
      .filter(Boolean)
      .join(" · ");
  };
  const revokingName = revoking ? nameOf(revoking) : "";
  const revokingSpace = revoking?.spaceName ?? "";

  const refresh = useCallback(async () => {
    try {
      setLoad({ kind: "ready", apps: await rpc.oauthGrants.list() });
    } catch {
      setLoad({ kind: "failed" });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // An error is announced by its role and takes focus, so the retry is next in line.
  const failed = load.kind === "failed";
  useEffect(() => {
    if (failed) loadErrorRef.current?.focus();
  }, [failed]);
  useEffect(() => {
    if (revokeFailed) revokeErrorRef.current?.focus();
  }, [revokeFailed]);

  async function revoke(app: ConnectedApp) {
    setSubmitting(true);
    setRevokeFailed(false);
    try {
      await rpc.oauthGrants.revoke({ grantId: app.id });
    } catch {
      setRevokeFailed(true);
      setSubmitting(false);
      return;
    }
    setSubmitting(false);
    setRevoking(null);
    await refresh();
    listRef.current?.focus();
  }

  function closeDialog() {
    const app = revoking;
    setRevoking(null);
    setRevokeFailed(false);
    if (app) requestAnimationFrame(() => buttons.current.get(app.id)?.focus());
  }

  if (load.kind === "loading") {
    return (
      <div className="space-y-2" aria-hidden>
        <Skeleton className="h-12.5 w-full rounded-card" />
        <Skeleton className="h-12.5 w-full rounded-card" />
      </div>
    );
  }
  if (load.kind === "failed") {
    return (
      <div className="flex flex-col items-start gap-3">
        <p
          ref={loadErrorRef}
          role="alert"
          tabIndex={-1}
          className="text-muted-foreground outline-none"
        >
          <Trans>Couldn&apos;t load connected apps.</Trans>
        </p>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setLoad({ kind: "loading" });
            void refresh();
          }}
        >
          <Trans>Retry</Trans>
        </Button>
      </div>
    );
  }

  const dates = new Intl.DateTimeFormat(i18n.locale || "en", {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <div ref={listRef} tabIndex={-1} className="outline-none">
      {load.apps.length === 0 ? (
        <p className="text-muted-foreground">
          <Trans>No connected apps.</Trans>
        </p>
      ) : (
        <SettingsGroup>
          {load.apps.map((app) => {
            const clientName = nameOf(app);
            const { spaceName } = app;
            return (
              <SettingRow key={app.id} label={clientName} subline={accessOf(app)}>
                <div className="flex items-center gap-3">
                  <span className="text-meta text-muted-foreground">
                    {app.lastUsedAt ? (
                      dates.format(new Date(app.lastUsedAt))
                    ) : (
                      <Trans>Never used</Trans>
                    )}
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={submitting}
                    aria-label={
                      configures(app)
                        ? t`Revoke access for ${clientName} in ${spaceName}`
                        : t`Revoke access for ${clientName}`
                    }
                    ref={(node) => {
                      if (node) buttons.current.set(app.id, node);
                      else buttons.current.delete(app.id);
                    }}
                    onClick={() => setRevoking(app)}
                  >
                    <Trans>Revoke</Trans>
                  </Button>
                </div>
              </SettingRow>
            );
          })}
        </SettingsGroup>
      )}
      <AlertDialog
        open={revoking !== null}
        onOpenChange={(open) => {
          if (!open && !submitting) closeDialog();
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {revoking
                ? configures(revoking)
                  ? t`Revoke access for ${revokingName} in ${revokingSpace}?`
                  : t`Revoke access for ${revokingName}?`
                : null}
            </AlertDialogTitle>
          </AlertDialogHeader>
          {revokeFailed ? (
            <p
              ref={revokeErrorRef}
              role="alert"
              tabIndex={-1}
              className="text-meta text-destructive outline-none"
            >
              <Trans>Couldn&apos;t revoke access.</Trans>
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={submitting}>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              disabled={submitting}
              aria-busy={submitting}
              onClick={() => revoking && void revoke(revoking)}
            >
              <Trans>Revoke</Trans>
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
