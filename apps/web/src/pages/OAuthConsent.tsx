import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@tangow/ui-web";
import { useCallback, useEffect, useState } from "react";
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

type State =
  | { kind: "loading" }
  | { kind: "ready"; clientName: string | null; space: { id: string; name: string }; busy: boolean }
  | { kind: "retry" }
  | { kind: "terminal" };

/** What a connected app is asking for: configure one space. */
export function OAuthConsentPage() {
  const { t } = useLingui();
  const query = signedOAuthQuery();
  const [state, setState] = useState<State>({ kind: query ? "loading" : "terminal" });

  const load = useCallback(async () => {
    if (!query) return;
    setState({ kind: "loading" });
    const result = await oauthRequest<{
      clientName: string | null;
      space: { id: string; name: string };
    }>(authorizationStepPath("consent", query));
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
  const title = ready ? t`Allow ${clientName} to configure ${spaceName}?` : undefined;
  useHeadingFocus(state.kind, title);

  async function decide(accept: boolean) {
    if (!query || !ready) return;
    setState({ ...ready, busy: true });
    const result = await oauthRequest("/api/auth/oauth2/consent", {
      accept,
      spaceId: ready.space.id,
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
          <Button type="submit" size="full" disabled={state.busy} aria-busy={state.busy}>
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
      <p>
        <Trans>Can read, create, and update bots, groups, routines, and skills.</Trans>
      </p>
    </OnboardingScreen>
  );
}
