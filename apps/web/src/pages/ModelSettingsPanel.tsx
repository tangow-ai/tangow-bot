import { Trans, useLingui } from "@lingui/react/macro";
import { failureText } from "../lib/failure-text";
import { SettingsGroup } from "./bot-page/page-kit";
import { DecisionModelSettingsPanel } from "./DecisionModelSettingsPanel";
import { RoutingSettings } from "./model-settings/routing-settings";
import { useModelSettings } from "./model-settings/use-model-settings";

export function ModelSettingsPanel({
  isOwner,
  onBusyChange,
}: {
  isOwner: boolean;
  onBusyChange: (busy: boolean) => void;
}) {
  const { t } = useLingui();
  const settings = useModelSettings();

  async function refreshModels() {
    settings.setError(null);
    try {
      await settings.refresh();
    } catch (error) {
      settings.setError(failureText(error, t`Could not load model settings`));
    }
  }

  return (
    <div data-testid="model-settings" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      {settings.loading ? (
        <p className="px-6 pt-1 text-reasoning text-muted-foreground sm:px-8">
          <Trans>Loading model catalog…</Trans>
        </p>
      ) : null}
      {settings.me && <RoutingSettings settings={settings} userId={settings.me.userId} />}
      {settings.error ? (
        <p className="mx-6 mt-4 text-sm text-destructive sm:mx-8">{settings.error}</p>
      ) : null}
      {isOwner ? (
        <div data-testid="decision-model-settings" className="mx-6 my-6 shrink-0 sm:mx-8">
          <SettingsGroup label={t`Decision model`}>
            <DecisionModelSettingsPanel onBusyChange={onBusyChange} onChange={refreshModels} />
          </SettingsGroup>
        </div>
      ) : null}
    </div>
  );
}
