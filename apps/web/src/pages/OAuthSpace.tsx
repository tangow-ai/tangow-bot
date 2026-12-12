import { Trans, useLingui } from "@lingui/react/macro";
import { Button, OptionTile } from "@tangow/ui-web";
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

interface Space {
  id: string;
  name: string;
}

type State =
  | { kind: "loading" }
  | { kind: "ready"; spaces: Space[]; selected: string | null; saving: boolean }
  | { kind: "retry"; spaces?: Space[]; selected?: string | null }
  | { kind: "terminal" };

/** Picks the space an authorized app will configure, between sign-in and consent. */
export function OAuthSpacePage() {
  const { t } = useLingui();
  const query = signedOAuthQuery();
  const [state, setState] = useState<State>({ kind: query ? "loading" : "terminal" });

  const load = useCallback(async () => {
    if (!query) return;
    setState({ kind: "loading" });
    const result = await oauthRequest<{ spaces: Space[]; selectedSpaceId: string | null }>(
      authorizationStepPath("space", query),
    );
    if (result.kind === "ok") {
      setState({
        kind: "ready",
        spaces: result.data.spaces,
        selected: result.data.selectedSpaceId,
        saving: false,
      });
    } else {
      setState({ kind: result.kind });
    }
  }, [query]);

  useEffect(() => {
    void load();
  }, [load]);

  const title = t`Choose a space`;
  useHeadingFocus(state.kind, state.kind === "ready" ? title : undefined);

  async function submit(spaces: Space[], selected: string) {
    if (!query) return;
    setState({ kind: "ready", spaces, selected, saving: true });
    const saved = await oauthRequest(`/api/auth/mcp/authorization/space`, {
      spaceId: selected,
      oauth_query: query,
    });
    if (saved.kind === "retry") return setState({ kind: "retry", spaces, selected });
    if (saved.kind !== "ok") return setState({ kind: "terminal" });
    const next = await oauthRequest("/api/auth/oauth2/continue", {
      postLogin: true,
      oauth_query: query,
    });
    if (next.kind !== "ok" || !followOAuthRedirect(next.data, query)) {
      setState({ kind: "terminal" });
    }
  }

  if (state.kind === "loading") return <OAuthLoading />;
  if (state.kind === "terminal") return <OAuthTerminal />;
  if (state.kind === "retry") {
    const { spaces, selected } = state;
    return (
      <OAuthRetry
        onRetry={() => (spaces && selected ? void submit(spaces, selected) : void load())}
      />
    );
  }
  const { spaces, selected, saving } = state;
  if (spaces.length === 0) {
    return (
      <OnboardingScreen
        compact
        title={<Trans>You don&apos;t have access to a space.</Trans>}
        scene={oauthScene}
        actions={null}
        onSubmit={(event) => event.preventDefault()}
      />
    );
  }
  const duplicated = new Set(
    spaces.map((space) => space.name).filter((name, index, all) => all.indexOf(name) !== index),
  );
  return (
    <OnboardingScreen
      title={title}
      scene={oauthScene}
      scroll
      onSubmit={(event) => {
        event.preventDefault();
        if (selected) void submit(spaces, selected);
      }}
      actions={
        <Button type="submit" size="full" disabled={!selected || saving} aria-busy={saving}>
          <Trans>Continue</Trans>
        </Button>
      }
    >
      <fieldset className="flex flex-col gap-2" aria-label={title}>
        {spaces.map((space) => (
          <OptionTile
            key={space.id}
            selected={space.id === selected}
            disabled={saving}
            onClick={() => setState({ kind: "ready", spaces, selected: space.id, saving })}
          >
            {duplicated.has(space.name) ? `${space.name} (${space.id})` : space.name}
          </OptionTile>
        ))}
      </fieldset>
    </OnboardingScreen>
  );
}
