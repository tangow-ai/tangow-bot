import { Trans, useLingui } from "@lingui/react/macro";
import { agentPermissions } from "@tangow/chat-ui/external-agents";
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
  const { t, i18n } = useLingui();
  const query = signedOAuthQuery();
  const [state, setState] = useState<State>({ kind: query ? "loading" : "terminal" });
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const prefix = useId();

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
  const requested = agentPermissions.filter(({ scope }) => ready?.scopes.includes(scope));
  // The client picks its own name, so only the address it returns to says where access really goes.
  const host = ready ? addressOf(ready.destination) : null;
  const title = ready ? t`What can ${clientName} do?` : undefined;
  const allowed = requested.filter(({ scope }) => checked[scope]).map(({ scope }) => scope);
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
      {requested.map(({ scope, label, subline }) => {
        const id = prefix + scope;
        return (
          <SettingRow
            key={scope}
            label={<label htmlFor={id}>{i18n._(label, { spaceName })}</label>}
            subline={<span id={`${id}-detail`}>{i18n._(subline)}</span>}
          >
            <Switch
              id={id}
              aria-describedby={`${id}-detail`}
              checked={checked[scope] ?? false}
              disabled={state.busy}
              onCheckedChange={(value) => setChecked((prev) => ({ ...prev, [scope]: value }))}
            />
          </SettingRow>
        );
      })}
    </OnboardingScreen>
  );
}
