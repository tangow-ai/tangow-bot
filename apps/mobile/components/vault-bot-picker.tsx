import type { VaultBots } from "@tangow/contracts";
import { useState } from "react";
import { useI18n } from "../lib/i18n";
import { Group, InkSwitch, LoadFailed, LoadingRows, Row } from "./bot-page/kit";

type VaultBot = { id: string; name: string };

export function VaultBotPicker({
  selection,
  allowAll,
  label,
  bots,
  failed,
  onRetry,
  disabled,
  onChange,
}: {
  selection: VaultBots;
  allowAll: boolean;
  label: string;
  bots: readonly VaultBot[] | null;
  failed: boolean;
  onRetry: () => void;
  disabled: boolean;
  onChange: (selection: VaultBots) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const selected =
    bots?.filter((bot) => selection !== "all" && selection.includes(bot.id)).map((bot) => bot.id) ??
    [];

  return (
    <Group>
      <Row
        label={t("Bots")}
        subline={label}
        chevron={open ? "down" : true}
        expanded={open}
        onPress={() => setOpen(!open)}
      />
      {open && (allowAll || selection === "all") ? (
        <Row
          label={t("All bots")}
          control={
            <InkSwitch
              accessibilityLabel={t("All bots")}
              value={selection === "all"}
              disabled={disabled}
              onValueChange={(checked) => onChange(checked ? "all" : [])}
            />
          }
        />
      ) : null}
      {open && selection !== "all" ? (
        bots ? (
          bots.map((bot) => (
            <Row
              key={bot.id}
              label={bot.name}
              control={
                <InkSwitch
                  accessibilityLabel={bot.name}
                  value={selected.includes(bot.id)}
                  disabled={disabled}
                  onValueChange={(checked) =>
                    onChange(
                      checked ? [...selected, bot.id] : selected.filter((id) => id !== bot.id),
                    )
                  }
                />
              }
            />
          ))
        ) : failed ? (
          <LoadFailed onRetry={onRetry} />
        ) : (
          <LoadingRows />
        )
      ) : null}
    </Group>
  );
}
