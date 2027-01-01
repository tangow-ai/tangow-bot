import { Trans } from "@lingui/react/macro";
import { Button } from "@tangow/ui-web";
import type { ReactNode } from "react";
import { Component } from "react";
import { getDebugMode } from "../lib/debug-mode";
import { QUICK_BAR_PATH } from "../lib/desktop";

/** A broken conversation would crash again at its own address: the app starts over without it. */
function startOver() {
  const { pathname } = window.location;
  if (pathname.startsWith("/app/") && pathname !== QUICK_BAR_PATH) window.location.assign("/app");
  else window.location.reload();
}

/** Takes the place of the app when drawing it fails, which would otherwise leave a blank page. */
export class CrashScreen extends Component<{ children: ReactNode }, { error?: { text: string } }> {
  override state: { error?: { text: string } } = {};

  static getDerivedStateFromError(error: unknown) {
    return { error: { text: String(error) } };
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div
        data-tangow-app-state="crashed"
        className="grid h-full place-items-center bg-background px-6 text-center"
      >
        <div role="alert" className="flex min-w-0 max-w-full flex-col items-center gap-4">
          <p className="text-row-name font-medium text-foreground">
            <Trans>Yikes, this screen just crashed</Trans>
          </p>
          <Button type="button" variant="quickReply" size="quickReply" onClick={startOver}>
            <Trans>Reload</Trans>
          </Button>
          {getDebugMode() ? (
            <p className="max-h-59 max-w-xl overflow-y-auto break-words font-mono text-xs text-muted-foreground">
              {error.text}
            </p>
          ) : null}
        </div>
      </div>
    );
  }
}
