import { useLingui } from "@lingui/react/macro";
import type { DesktopShortcutState } from "@tangow/contracts";
import { Button, SettingRow, Switch } from "@tangow/ui-web";
import { useEffect, useState } from "react";
import { desktopBridge } from "../lib/desktop";
import { setShortcutRecording, shortcutFromKeyPress, shortcutLabel } from "../lib/desktop-shortcut";
import { SettingsGroup } from "./bot-page/page-kit";

const DEFAULT_SHORTCUT = "Alt+Space";

/**
 * The macOS app's global shortcut to the primary bot: press the combination to record another,
 * or switch it off. Renders nothing outside the macOS app.
 */
export function DesktopShortcutRow({ primaryBotName }: { primaryBotName?: string }) {
  const { t } = useLingui();
  const bridge = desktopBridge()?.shortcut;
  const [state, setState] = useState<DesktopShortcutState | null>(null);
  const [recording, setRecording] = useState(false);
  /** A combination refused because another app holds it. */
  const [refused, setRefused] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    void bridge
      ?.state()
      .then((next) => {
        if (current) setState(next);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [bridge]);

  useEffect(() => {
    setShortcutRecording(recording);
    return () => setShortcutRecording(false);
  }, [recording]);

  if (!bridge || !state) return null;
  const label = primaryBotName ? t`${primaryBotName} shortcut` : t`Shortcut`;

  async function choose(accelerator: string | null) {
    setRecording(false);
    setFailed(false);
    try {
      const next = await bridge!.set(accelerator);
      setState({ accelerator: next.accelerator, active: next.active });
      setRefused(next.taken ? accelerator : null);
    } catch {
      setFailed(true);
    }
  }

  const held = refused ?? (state.active ? null : state.accelerator);
  const combo = held ? shortcutLabel(held) : "";
  const subline = failed
    ? t`Couldn't save the shortcut`
    : held
      ? t`Another app uses ${combo}`
      : null;

  return (
    <SettingsGroup>
      <SettingRow label={label} subline={subline} data-testid="desktop-shortcut">
        <span className="flex items-center gap-3">
          {state.accelerator ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setRefused(null);
                setFailed(false);
                setRecording(true);
              }}
              onBlur={() => setRecording(false)}
              onKeyDown={(event) => {
                if (!recording) return;
                event.preventDefault();
                event.stopPropagation();
                if (event.key === "Escape") {
                  setRecording(false);
                  return;
                }
                const accelerator = shortcutFromKeyPress(event.nativeEvent);
                if (accelerator) void choose(accelerator);
              }}
            >
              {recording ? t`Press keys…` : shortcutLabel(state.accelerator)}
            </Button>
          ) : null}
          <Switch
            aria-label={label}
            checked={state.accelerator !== null}
            onCheckedChange={(on) => void choose(on ? DEFAULT_SHORTCUT : null)}
          />
        </span>
      </SettingRow>
    </SettingsGroup>
  );
}
