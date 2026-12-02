import { Trans } from "@lingui/react/macro";
import { Button } from "@tangow/ui-web";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { authClient } from "../lib/auth";
import { dropInvite } from "../lib/pending-invite";
import { clearSpaceSelection, rpc, selectSpace } from "../lib/rpc";
import { OnboardingScreen, PlateScene } from "./onboarding-screen";

type InviteState =
  | { kind: "loading" }
  | {
      kind: "ready";
      spaceName: string;
      inviterName: string;
      email: string;
      forYou: boolean;
      joining: boolean;
    }
  | { kind: "unavailable" };

/** The invite on the gift: who sends it and where, before joining. */
export function InvitePage() {
  const { token = "" } = useParams();
  const navigate = useNavigate();
  const [state, setState] = useState<InviteState>({ kind: "loading" });

  useEffect(() => {
    dropInvite();
    let cancelled = false;
    void rpc.spaces
      .invitation({ token })
      .catch(() => null)
      .then((invitation) => {
        if (cancelled) return;
        setState(
          invitation ? { kind: "ready", ...invitation, joining: false } : { kind: "unavailable" },
        );
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function join() {
    if (state.kind !== "ready") return;
    setState({ ...state, joining: true });
    try {
      const { spaceId } = await rpc.spaces.acceptInvite({ token });
      selectSpace(spaceId);
      navigate("/app", { replace: true });
    } catch {
      setState({ kind: "unavailable" });
    }
  }

  const scene = <PlateScene step="invite" />;
  const prevent = (event: { preventDefault: () => void }) => event.preventDefault();

  if (state.kind === "loading") {
    return <OnboardingScreen title={null} scene={scene} actions={null} onSubmit={prevent} />;
  }

  if (state.kind === "unavailable") {
    return (
      <OnboardingScreen
        compact
        title={<Trans>This link has expired or was already used.</Trans>}
        scene={scene}
        onSubmit={(event) => {
          event.preventDefault();
          navigate("/app", { replace: true });
        }}
        actions={
          <Button type="submit" size="full">
            <Trans>Continue</Trans>
          </Button>
        }
      >
        <p>
          <Trans>Ask for a new invite.</Trans>
        </p>
      </OnboardingScreen>
    );
  }

  const { spaceName, inviterName, email, forYou, joining } = state;
  return (
    <OnboardingScreen
      compact
      title={<Trans>{inviterName} sent you a gift.</Trans>}
      scene={scene}
      onSubmit={(event) => {
        event.preventDefault();
        // Signed out, the invite route holds the link until they sign in again.
        if (forYou) void join();
        else void authClient.signOut().then(clearSpaceSelection);
      }}
      actions={
        <Button type="submit" size="full" disabled={joining} aria-busy={joining}>
          {/* The line above names the space: a long name would not fit the button. */}
          {forYou ? <Trans>Join</Trans> : <Trans>Use another account</Trans>}
        </Button>
      }
    >
      <p>
        {forYou ? (
          <Trans>A seat in {spaceName}.</Trans>
        ) : (
          <Trans>This invite is for {email}.</Trans>
        )}
      </p>
    </OnboardingScreen>
  );
}
