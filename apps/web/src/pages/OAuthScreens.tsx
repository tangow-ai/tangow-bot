import { Trans } from "@lingui/react/macro";
import { Button, Spinner } from "@tangow/ui-web";
import { useEffect } from "react";
import { OnboardingScreen, PlateScene } from "./onboarding-screen";

const scene = <PlateScene step="invite" />;
const prevent = (event: { preventDefault: () => void }) => event.preventDefault();

/** Moves focus to the page's heading when a step appears, so a screen reader starts there. */
export function useHeadingFocus(key: unknown, title?: string) {
  useEffect(() => {
    if (title) document.title = title;
    const heading = document.querySelector<HTMLElement>("h1");
    if (!heading) return;
    heading.tabIndex = -1;
    heading.classList.add("outline-none");
    heading.focus({ preventScroll: true });
  }, [key, title]);
}

export function OAuthLoading() {
  return (
    <OnboardingScreen title={null} scene={scene} actions={null} onSubmit={prevent}>
      <Spinner />
    </OnboardingScreen>
  );
}

/** Nothing the person can do here: the external agent has to start again. */
export function OAuthTerminal() {
  useHeadingFocus("terminal");
  return (
    <OnboardingScreen
      compact
      title={<Trans>Start again from your external agent.</Trans>}
      scene={scene}
      actions={null}
      onSubmit={prevent}
    />
  );
}

export function OAuthRetry({ onRetry }: { onRetry: () => void }) {
  useHeadingFocus("retry");
  return (
    <OnboardingScreen
      compact
      title={<Trans>Couldn&apos;t reach Tangow.</Trans>}
      scene={scene}
      actions={
        <Button type="submit" size="full">
          <Trans>Retry</Trans>
        </Button>
      }
      onSubmit={(event) => {
        event.preventDefault();
        onRetry();
      }}
    />
  );
}

export { scene as oauthScene };
