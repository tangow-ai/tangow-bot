import { useLingui } from "@lingui/react/macro";
import { useHarnessSignedIn } from "@tangow/chat-ui/harness-auth";
import type { ModelCategory, ThinkingLevel } from "@tangow/contracts";
import { parseModelOptionKey, spaceModelChoices, thinkingChoices } from "@tangow/core";
import { ModelThinkingOptions } from "@tangow/ui-web";
import { useState } from "react";
import { failureText } from "../../lib/failure-text";
import { harnessAuth, rpc } from "../../lib/rpc";
import { thinkingLevelLabel } from "../bot-page/model-options";
import { ModelPicker } from "./model-picker";
import type { ModelSettings } from "./use-model-settings";

export function RoutingSettings({ settings, userId }: { settings: ModelSettings; userId: string }) {
  const { t } = useLingui();
  const [saving, setSaving] = useState(false);
  const { routing, catalog, credentials, me } = settings;
  const signedIn = useHarnessSignedIn(userId, harnessAuth);
  const choices = spaceModelChoices(settings, signedIn ?? false, t`Auto`);
  const categories: Array<{ category: ModelCategory; label: string }> = [
    { category: "fast", label: t`Quick` },
    { category: "everyday", label: t`Everyday` },
    { category: "complex", label: t`Complex` },
  ];
  async function save(action: () => Promise<unknown>) {
    setSaving(true);
    settings.setError(null);
    try {
      await action();
      await settings.refresh();
    } catch (error) {
      settings.setError(failureText(error, t`Could not change the default model`));
    } finally {
      setSaving(false);
    }
  }
  function assign(
    category: ModelCategory,
    key: string,
    thinkingLevel: ThinkingLevel | null = null,
  ) {
    const model = parseModelOptionKey(key);
    return save(() =>
      model
        ? rpc.models.setCategory({ category, ...model, thinkingLevel })
        : rpc.models.clearCategory({ category }),
    );
  }
  return (
    <fieldset
      disabled={saving || settings.loading}
      className="mx-6 mt-5 flex min-w-0 shrink-0 flex-col gap-3 sm:mx-8"
    >
      <div>
        <div className="text-meta text-muted-foreground">{t`Your default`}</div>
        <ModelPicker
          ariaLabel={t`Your default`}
          value={choices.value}
          selectedLabel={choices.label ?? t`Deployment default`}
          options={choices.options.map(({ value, group, label }) => ({
            id: value,
            provider: group,
            label,
            billing: "",
          }))}
          onChange={(key) => {
            if (key === choices.value) return;
            const model = parseModelOptionKey(key);
            void save(() =>
              model ? rpc.models.setDefault(model) : rpc.models.setAuto({ enabled: true }),
            );
          }}
        />
      </div>
      {routing.auto ? (
        <details>
          <summary className="cursor-pointer py-2 text-row-name text-foreground">{t`How Auto chooses`}</summary>
          <div className="rounded-card bg-group shadow-group">
            {categories.map(({ category, label }) => {
              const assignment = routing.categories.find((item) => item.category === category);
              const key = assignment ? `${assignment.provider}::${assignment.modelId}` : "";
              const { levels } = thinkingChoices({ catalog, credentials, me }, key);
              return (
                <section
                  key={category}
                  aria-label={label}
                  className="flex flex-col gap-2 border-b border-border px-3.5 py-3 last:border-0"
                >
                  <div className="text-meta text-foreground">{label}</div>
                  <ModelPicker
                    ariaLabel={label}
                    value={key}
                    options={[
                      { id: "", provider: "", label: t`Default`, billing: "" },
                      ...choices.categoryOptions.map((option) => ({
                        id: option.key,
                        provider: option.provider,
                        label: option.label,
                        billing: "",
                      })),
                    ]}
                    onChange={(value) => void assign(category, value)}
                  />
                  {assignment && levels.length ? (
                    <ModelThinkingOptions
                      advancedLabel={t`Advanced`}
                      thinkingLabel={t`Supports thinking`}
                      reasoning={assignment.thinkingLevel != null}
                      onReasoningChange={(enabled) =>
                        void assign(category, key, enabled ? (levels[0] ?? null) : null)
                      }
                      thinkingLevel={assignment.thinkingLevel}
                      onThinkingLevelChange={(value) =>
                        void assign(category, key, levels.find((level) => level === value) ?? null)
                      }
                      thinkingLevelOptions={levels.map((level) => ({
                        value: level,
                        label: thinkingLevelLabel(level),
                      }))}
                      thinkingLevelLabel={t`Reasoning effort`}
                      thinkingLevelDefaultLabel={t`Default`}
                    />
                  ) : null}
                </section>
              );
            })}
          </div>
        </details>
      ) : null}
    </fieldset>
  );
}
