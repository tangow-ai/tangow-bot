import { Trans, useLingui } from "@lingui/react/macro";
import { Button, OptionTile, SettingRow, Switch } from "@tangow/ui-web";
import { useCallback, useEffect, useId, useState } from "react";
import {
  authorizationStepPath,
  followOAuthRedirect,
  oauthRequest,
  signedOAuthQuery,
} from "../lib/mcp-oauth";
import {
  OAuthLoading,
  OAuthRetry,
  OAuthTerminal,
  oauthScene,
  useHeadingFocus,
} from "./OAuthScreens";
import { OnboardingScreen } from "./onboarding-screen";

interface Asked {
  clientName: string | null;
  space: { id: string; name: string };
  scopes: string[];
}

type State =
  | { kind: "loading" }
  | ({ kind: "ready"; busy: boolean } & Asked)
  | { kind: "retry" }
  | { kind: "terminal" };

/** What a connected app is asking for: configure one space, talk to the primary bot, or both. */
export function OAuthConsentPage() {
  const { t } = useLingui();
  const query = signedOAuthQuery();
  const [state, setState] = useState<State>({ kind: query ? "loading" : "terminal" });
  const [level, setLevel] = useState<"read" | "chat" | null>(null);
  const [configure, setConfigure] = useState(false);
  const configureId = useId();

  const load = useCallback(async () => {
    if (!query) return;
    setState({ kind: "loading" });
    const result = await oauthRequest<Asked>(authorizationStepPath("consent", query));
    setState(
      result.kind === "ok" ? { kind: "ready", ...result.data, busy: false } : { kind: result.kind },
    );
  }, [query]);

  useEffect(() => {
    void load();
  }, [load]);

  const ready = state.kind === "ready" ? state : null;
  const clientName = ready?.clientName?.trim() || t`Unnamed app`;
  const spaceName = ready?.space.name ?? "";
  const asks = (scope: string) => ready?.scopes.includes(scope) ?? false;
  const conversation = asks("tangow:read");
  const title = !ready
    ? undefined
    : conversation
      ? t`What can ${clientName} do?`
      : t`Allow ${clientName} to configure ${spaceName}?`;
  const allowed = conversation
    ? [
        ...(configure ? ["tangow:configure"] : []),
        ...(level ? ["tangow:read"] : []),
        ...(level === "chat" ? ["tangow:chat"] : []),
      ]
    : (ready?.scopes ?? []);
  useHeadingFocus(state.kind, title);

  async function decide(accept: boolean) {
    if (!query || !ready) return;
    setState({ ...ready, busy: true });
    const result = await oauthRequest("/api/auth/oauth2/consent", {
      accept,
      spaceId: ready.space.id,
      scopes: allowed,
      oauth_query: query,
    });
    if (result.kind !== "ok" || !followOAuthRedirect(result.data, query)) {
      setState({ kind: "terminal" });
    }
  }

  if (state.kind === "loading") return <OAuthLoading />;
  if (state.kind === "terminal") return <OAuthTerminal />;
  if (state.kind === "retry") return <OAuthRetry onRetry={() => void load()} />;
  const configures = (
    <Trans>Can read, create, and update bots, groups, routines, and skills.</Trans>
  );
  return (
    <OnboardingScreen
      compact
      title={title}
      scene={oauthScene}
      onSubmit={(event) => {
        event.preventDefault();
        void decide(true);
      }}
      actions={
        <>
          <Button
            type="submit"
            size="full"
            disabled={state.busy || allowed.length === 0}
            aria-busy={state.busy}
          >
            <Trans>Allow</Trans>
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={state.busy}
            onClick={() => void decide(false)}
          >
            <Trans>Deny</Trans>
          </Button>
        </>
      }
    >
      {conversation ? (
        <>
          <fieldset className="flex flex-col gap-2" aria-label={title} disabled={state.busy}>
            <OptionTile
              selected={level === "read"}
              onClick={() => setLevel(level === "read" ? null : "read")}
            >
              <Trans>Read messages with your primary bot</Trans>
            </OptionTile>
            {asks("tangow:chat") ? (
              <OptionTile
                selected={level === "chat"}
                detail={
                  <Trans>Your primary bot can use your apps and bots in all your spaces.</Trans>
                }
                onClick={() => setLevel(level === "chat" ? null : "chat")}
              >
                <Trans>Read and send messages</Trans>
              </OptionTile>
            ) : null}
          </fieldset>
          {asks("tangow:configure") ? (
            <SettingRow
              label={<label htmlFor={configureId}>{t`Configure ${spaceName}`}</label>}
              subline={configures}
            >
              <Switch
                id={configureId}
                checked={configure}
                disabled={state.busy}
                onCheckedChange={setConfigure}
              />
            </SettingRow>
          ) : null}
        </>
      ) : (
        <p>{configures}</p>
      )}
    </OnboardingScreen>
  );
}
