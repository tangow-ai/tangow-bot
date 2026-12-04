import { Trans, useLingui } from "@lingui/react/macro";
import { buttonVariants, cn } from "@tangow/ui-web";
import type { RefObject } from "react";
import { useLayoutEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { OnboardingScreen, PlateScene } from "./onboarding-screen";

export function WelcomePage() {
  const { i18n } = useLingui();
  const lines = useRef<HTMLSpanElement>(null);
  useFitWidth(lines, i18n.locale);
  return (
    <div className="contents" data-tangow-surface="welcome">
      <OnboardingScreen
        onSubmit={(event) => event.preventDefault()}
        poster
        title={
          <span ref={lines} className="rk-onboarding-poster-lines">
            <Trans>
              Mold a bot.
              <br />
              Give it a job.
            </Trans>
          </span>
        }
        scene={<PlateScene step="welcome" />}
        actions={
          <>
            <Link to="/sign-up" className={cn(buttonVariants({ size: "full" }), "no-underline")}>
              <Trans>Sign up</Trans>
            </Link>
            <Link to="/sign-in">
              <Trans>Sign in</Trans>
            </Link>
          </>
        }
      />
    </div>
  );
}

/** The poster keeps its two lines in every language: a line longer than the column shrinks the type to fit. */
function useFitWidth(ref: RefObject<HTMLElement | null>, locale: string) {
  useLayoutEffect(() => {
    const element = ref.current;
    const column = element?.parentElement;
    if (!element || !column) return;
    const shrink = () => {
      element.style.fontSize = "";
      const overflow = element.scrollWidth / element.clientWidth;
      if (overflow > 1) element.style.fontSize = `${1 / overflow}em`;
    };
    shrink();
    const observer = new ResizeObserver(shrink);
    observer.observe(column);
    void document.fonts?.ready.then(shrink);
    return () => observer.disconnect();
  }, [ref, locale]);
}
