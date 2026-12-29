import { useLingui } from "@lingui/react/macro";
import { useHarnessSignedIn } from "@tangow/chat-ui/harness-auth";
import { memoryModelChoices, parseModelOptionKey } from "@tangow/core";
import { useState } from "react";
import { harnessAuth, rpc } from "../../lib/rpc";
import { ModelPicker } from "./model-picker";
import { useModelSettings } from "./use-model-settings";

export function MemoryModelSetting() {
  const { t } = useLingui();
  const settings = useModelSettings();
  const { me, error, setError } = settings;
  const [saving, setSaving] = useState(false);
  const signedIn = useHarnessSignedIn(me?.userId ?? "", harnessAuth);
  const choices = memoryModelChoices(settings, signedIn, {
    own: t`Each bot's own`,
    unavailable: t`Unavailable`,
  });

  if (!choices) return null;

  async function choose(key: string) {
    if (key === choices?.value) return;
    setSaving(true);
    setError(null);
    try {
      await rpc.preferences.update({ memoryModel: parseModelOptionKey(key) });
      await settings.refresh();
    } catch {
      setError(t`Could not save`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <fieldset disabled={saving} className="mb-5 min-w-0">
      <div className="text-meta text-muted-foreground">{t`Search model`}</div>
      <ModelPicker
        ariaLabel={t`Search model`}
        value={choices.value}
        selectedLabel={choices.label}
        options={choices.options.map(({ value, group, label }) => ({
          id: value,
          provider: group,
          label,
          billing: "",
        }))}
        onChange={choose}
      />
      {error ? (
        <p role="alert" className="text-meta text-destructive">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
