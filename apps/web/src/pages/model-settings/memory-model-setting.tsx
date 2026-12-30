import { useLingui } from "@lingui/react/macro";
import { useHarnessSignedIn } from "@tangow/chat-ui/harness-auth";
import { useNightReview } from "@tangow/chat-ui/memory";
import { memoryModelChoices, parseModelOptionKey } from "@tangow/core";
import { SettingRow, Switch } from "@tangow/ui-web";
import { useState } from "react";
import { harnessAuth, rpc } from "../../lib/rpc";
import { SettingsGroup } from "../bot-page/page-kit";
import { ModelPicker } from "./model-picker";
import type { useModelSettings } from "./use-model-settings";

const readMe = () => rpc.me();

export function MemoryModelSetting({
  settings,
  enabled,
  total,
  onOpenApps,
}: {
  settings: ReturnType<typeof useModelSettings>;
  enabled: number;
  total: number;
  onOpenApps: () => void;
}) {
  const { t, i18n } = useLingui();
  const { me, setMe, error, setError } = settings;
  const [saving, setSaving] = useState(false);
  const signedIn = useHarnessSignedIn(me?.userId ?? "", harnessAuth);
  const review = useNightReview(me, i18n.locale, readMe, setMe);

  async function save(input: Parameters<typeof rpc.preferences.update>[0]) {
    setSaving(true);
    setError(null);
    try {
      setMe(await rpc.preferences.update(input));
    } catch {
      setError(t`Could not save`);
    } finally {
      setSaving(false);
    }
  }

  function picker(field: "memoryModel" | "nightModel", label: string) {
    const choices = memoryModelChoices(
      settings,
      signedIn,
      {
        own: t`Each bot's own`,
        unavailable: t`Unavailable`,
      },
      field,
    );
    if (!choices) return null;
    return (
      <ModelPicker
        rowLabel={label}
        ariaLabel={label}
        grouped={field === "nightModel"}
        value={choices.value}
        selectedLabel={choices.label}
        options={choices.options.map(({ value, group, label }) => ({
          id: value,
          provider: group,
          label,
          billing: "",
        }))}
        onChange={(key) => {
          if (key !== choices.value) void save({ [field]: parseModelOptionKey(key) });
        }}
      />
    );
  }

  const search = picker("memoryModel", t`Search model`);
  if (me?.dreamOn === undefined && !search) return null;
  const label = t`Review every night`;
  return (
    <fieldset disabled={saving} className="flex min-w-0 flex-col gap-4 md:gap-6">
      {me?.dreamOn !== undefined ? (
        <SettingsGroup phoneRows allowOverflow label={t`At night`}>
          <SettingRow
            phoneRows
            label={label}
            subline={
              review?.state === "failed" ? (
                <span className="flex flex-wrap items-baseline gap-x-1.5">
                  <span className="text-destructive">
                    {review.bots ? t`Last review failed for ${review.bots}` : t`Last review failed`}
                  </span>
                  <button
                    type="button"
                    className="rk-press relative font-medium text-foreground after:absolute after:-bottom-2.5 after:left-1/2 after:h-11 after:w-full after:min-w-11 after:-translate-x-1/2"
                    onClick={() => void save({ dreamOn: true })}
                  >{t`Retry`}</button>
                </span>
              ) : review?.state === "running" ? (
                t`Reviewing now`
              ) : review ? (
                t`Last review ${review.date}`
              ) : null
            }
          >
            <Switch
              aria-label={label}
              checked={me.dreamOn}
              onCheckedChange={(dreamOn) => void save({ dreamOn })}
            />
          </SettingRow>
          {me.dreamOn ? picker("nightModel", t`Model`) : null}
          {me.dreamOn && total ? (
            <SettingRow
              phoneRows
              label={t`Apps`}
              value={
                <span className="max-md:text-composer">
                  {enabled === total ? t`All` : t`${enabled} of ${total}`}
                </span>
              }
              chevron
              data-opens="night-apps"
              onClick={onOpenApps}
            />
          ) : null}
        </SettingsGroup>
      ) : null}
      {search}
      {error ? (
        <p role="alert" className="text-meta text-destructive">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
