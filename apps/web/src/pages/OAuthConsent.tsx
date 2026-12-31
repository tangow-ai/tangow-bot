import { Trans, useLingui } from "@lingui/react/macro";
import { Button, SettingRow, Switch } from "@tangow/ui-web";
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
  destination: Destination;
}

type Destination =
  | { kind: "loopback" }
  | { kind: "https"; host: string }
  | { kind: "scheme"; scheme: string; host: string };

/** The address that receives the access, or null for an app listening on this computer. */
function addressOf(destination: Destination): string | null {
  if (destination.kind === "loopback") return null;
  if (destination.kind === "https") return destination.host;
  // A custom scheme can open an app or a website, so show it instead of guessing.
  const { scheme, host } = destination;
  return host ? `${scheme}://${host}` : `${scheme}:`;
}

type State =
  | { kind: "loading" }
  | ({ kind: "ready"; busy: boolean } & Asked)
  | { kind: "retry" }
  | { kind: "terminal" };

export function OAuthConsentPage() {
  const { t } = useLingui();
  const query = signedOAuthQuery();
  const [state, setState] = useState<State>({ kind: query ? "loading" : "terminal" });
  const [memory, setMemory] = useState(false);
  const memoryId = useId();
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
  const clientName = ready?.clientName?.trim() || t`Unnamed agent`;
  const spaceName = ready?.space.name ?? "";
  const asks = (scope: string) => ready?.scopes.includes(scope) ?? false;
  // The client picks its own name, so only the address it returns to says where access really goes.
  const host = ready ? addressOf(ready.destination) : null;
  const title = ready ? t`What can ${clientName} do?` : undefined;
  const allowed = [
    ...(memory ? ["tangow:memory"] : []),
    ...(configure ? ["tangow:configure"] : []),
  ];
  useHeadingFocus(state.kind, title);

  async function decide(accept: boolean) {
    if (!query || !ready || ready.busy || (accept && !allowed.length)) return;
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
      <p className="wrap-anywhere">
        {host ? (
          <Trans>Access goes to {host}</Trans>
        ) : (
          <Trans>Access goes to an app on this computer</Trans>
        )}
      </p>
      {asks("tangow:memory") ? (
        <SettingRow
          label={
            <label htmlFor={memoryId}>
              <Trans>Read your memory</Trans>
            </label>
          }
          subline={
            <span id={`${memoryId}-detail`}>
              <Trans>
                Your memories and your conversations with your bots, in all your spaces.
              </Trans>
            </span>
          }
        >
          <Switch
            id={memoryId}
            aria-describedby={`${memoryId}-detail`}
            checked={memory}
            disabled={state.busy}
            onCheckedChange={setMemory}
          />
        </SettingRow>
      ) : null}
      {asks("tangow:configure") ? (
        <SettingRow
          label={<label htmlFor={configureId}>{t`Configure ${spaceName}`}</label>}
          subline={
            <span id={`${configureId}-detail`}>
              <Trans>
                View, create and update your bots, channels, routines and skills in this space.
              </Trans>
            </span>
          }
        >
          <Switch
            id={configureId}
            aria-describedby={`${configureId}-detail`}
            checked={configure}
            disabled={state.busy}
            onCheckedChange={setConfigure}
          />
        </SettingRow>
      ) : null}
    </OnboardingScreen>
  );
}
