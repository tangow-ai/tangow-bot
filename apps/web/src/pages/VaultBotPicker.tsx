import { useLingui } from "@lingui/react/macro";
import type { VaultBots } from "@tangow/contracts";
import { vaultBotLabel } from "@tangow/core";
import { Checkbox, SettingRow, Switch } from "@tangow/ui-web";
import { useState } from "react";
import { SettingsGroup } from "./bot-page/page-kit";

type VaultBot = { id: string; name: string };

export function VaultBotPicker({
  selection,
  allowAll,
  bots,
  disabled,
  onChange,
}: {
  selection: VaultBots;
  allowAll: boolean;
  bots: readonly VaultBot[];
  disabled: boolean;
  onChange: (selection: VaultBots) => void;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const label = vaultBotLabel(selection, bots, {
    all: t`All bots`,
    none: t`No bots`,
    selected: t`Selected bots`,
  });
  const selected = bots
    .filter((bot) => selection !== "all" && selection.includes(bot.id))
    .map((bot) => bot.id);

  return (
    <SettingsGroup>
      <SettingRow
        label={t`Bots`}
        subline={label}
        chevron
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      />
      {open && (allowAll || selection === "all") ? (
        <SettingRow label={t`All bots`}>
          <Switch
            checked={selection === "all"}
            aria-label={t`All bots`}
            disabled={disabled}
            onCheckedChange={(checked) => onChange(checked ? "all" : [])}
          />
        </SettingRow>
      ) : null}
      {open && selection !== "all"
        ? bots.map((bot) => (
            <SettingRow key={bot.id} label={bot.name}>
              <Checkbox
                aria-label={bot.name}
                checked={selected.includes(bot.id)}
                disabled={disabled}
                onCheckedChange={(checked) =>
                  onChange(checked ? [...selected, bot.id] : selected.filter((id) => id !== bot.id))
                }
              />
            </SettingRow>
          ))
        : null}
    </SettingsGroup>
  );
}
