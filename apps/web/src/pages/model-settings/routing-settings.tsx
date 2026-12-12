import { Trans, useLingui } from "@lingui/react/macro";
import { useHarnessAuth } from "@tangow/chat-ui/harness-auth";
import type { ModelCategory, ThinkingLevel } from "@tangow/contracts";
import {
  agentModelOptions,
  harnessOptions,
  parseModelOptionKey,
  thinkingChoices,
} from "@tangow/core";
import {
  Button,
  Input,
  ModelThinkingOptions,
  NativeSelect,
  NativeSelectOption,
} from "@tangow/ui-web";
import { useId, useState } from "react";
import { rpc } from "../../lib/rpc";
import { thinkingLevelLabel } from "../bot-page/model-options";
import { ModelPicker } from "./model-picker";
import type { ModelSettings } from "./use-model-settings";

export function RoutingSettings({ settings }: { settings: ModelSettings }) {
  const { t } = useLingui();
  const id = useId();
  const [saving, setSaving] = useState(false);
  const { routing, catalog, credentials, me } = settings;
  const claude = me?.defaultProvider === "claude-code";
  const autoUnavailable = claude && !routing.claudeAutoAvailable;
  const options = agentModelOptions(credentials, catalog, me?.defaultProvider, t`Auto`);
  const categories: Array<{ category: ModelCategory; label: string }> = [
    { category: "fast", label: t`Fast` },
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
      settings.setError(
        error instanceof Error ? error.message : t`Could not change the default model`,
      );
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
      <label
        htmlFor={`${id}-harness`}
        className="flex flex-col gap-1.5 text-meta text-muted-foreground"
      >
        {t`Harness`}
        <NativeSelect
          id={`${id}-harness`}
          aria-label={t`Harness`}
          value={claude ? "claude-code" : "pi-native"}
          onChange={(event) => {
            const provider = event.target.value;
            void save(() =>
              provider === "claude-code"
                ? rpc.models.setDefault({ provider, modelId: "sonnet" })
                : rpc.models.setAuto({ enabled: false }),
            );
          }}
        >
          {harnessOptions.map(({ value, label }) => (
            <NativeSelectOption key={value} value={value}>
              {label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </label>
      <label htmlFor={id} className="flex flex-col gap-1.5 text-meta text-muted-foreground">
        {t`Active model`}
        <NativeSelect
          id={id}
          aria-label={t`Active model`}
          value={routing.auto ? "auto" : `${me?.defaultProvider}::${me?.defaultModel}`}
          onChange={(event) => {
            const key = event.target.value;
            void save(async () => {
              if (key === "auto") {
                await rpc.models.setAuto({ enabled: true });
                return;
              }
              const model = parseModelOptionKey(key);
              if (model) {
                await rpc.models.setDefault(model);
              }
            });
          }}
        >
          {!claude ? <NativeSelectOption value="auto">{t`Auto`}</NativeSelectOption> : null}
          {!options.some(
            (option) => option.key === `${me?.defaultProvider}::${me?.defaultModel}`,
          ) ? (
            <NativeSelectOption value={`${me?.defaultProvider}::${me?.defaultModel}`}>
              {me?.defaultModel ?? t`Deployment default`}
            </NativeSelectOption>
          ) : null}
          {options.map((option) => (
            <NativeSelectOption
              key={option.key}
              value={option.key}
              disabled={autoUnavailable && option.modelId === "auto"}
            >
              {option.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </label>
      {autoUnavailable ? (
        <p
          role="alert"
          className="text-sm text-destructive"
        >{t`Claude Code Auto requires a Decision Model.`}</p>
      ) : null}
      <ClaudeSignIn />
      {routing.auto ? (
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
                    ...options.map((option) => ({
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
      ) : null}
    </fieldset>
  );
}

const harnessAuth = (input: Parameters<typeof rpc.models.harnessAuth>[0]) =>
  rpc.models.harnessAuth(input);
function ClaudeSignIn() {
  const { t } = useLingui();
  const auth = useHarnessAuth(harnessAuth, (url) =>
    window.open(url, "_blank", "noopener,noreferrer"),
  );
  return (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-row-name">
      <span>Claude Code</span>
      {auth.pending ? (
        <>
          <a
            href={auth.pending.verificationUri}
            target="_blank"
            rel="noreferrer"
            className="underline"
          >
            claude.ai
          </a>
          <form
            className="flex w-full items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void auth.submit();
            }}
          >
            <Input
              type="password"
              autoComplete="off"
              aria-label={t`Authorization code`}
              placeholder={t`Authorization code`}
              value={auth.code}
              onChange={(event) => auth.setCode(event.target.value)}
            />
            <Button type="submit" size="sm" disabled={auth.busy || !auth.code.trim()}>
              <Trans>Submit</Trans>
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={auth.cancel}>
              <Trans>Cancel</Trans>
            </Button>
          </form>
        </>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={auth.busy}
          onClick={() => void auth.toggle()}
        >
          {auth.connected ? <Trans>Disconnect</Trans> : <Trans>Sign in</Trans>}
        </Button>
      )}
      {auth.error ? (
        <span role="alert" className="w-full text-destructive">
          <Trans>Try again</Trans>
        </span>
      ) : null}
    </div>
  );
}
