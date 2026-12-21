import { useLingui } from "@lingui/react/macro";
import { BOT_NAME_MAX_LENGTH, BOT_TITLE_MAX_LENGTH, characterById } from "@tangow/contracts";
import type { FieldSaveState } from "@tangow/core";
import type { FieldSave } from "@tangow/ui-web";
import { SaveMeta, TextSettingField } from "@tangow/ui-web";
import { CharacterPicker } from "./CharacterPicker";
import type { BotPageContext } from "./page-kit";
import { useBotField, useSaveLabels } from "./page-kit";

/** Read-only (an archived bot), the name and title still read as text, not as greyed fields. */
const HERO_INPUT =
  "h-auto border-transparent bg-transparent px-2 py-0.5 text-center dark:bg-transparent disabled:bg-transparent disabled:opacity-100 dark:disabled:bg-transparent";

/** The avatar, name and title at the top of the page, each saving on its own unless read-only. */
export function BotHero({ page }: { page: BotPageContext }) {
  const { t } = useLingui();
  const labels = useSaveLabels();
  const { bot, readOnly } = page;
  const name = useBotField(page, "name", bot.name, (value) => ({ name: value }));
  const title = useBotField(page, "title", bot.title, (value) => ({ title: value }));
  const character = useBotField(
    page,
    "avatarCharacter",
    characterById(bot.avatarCharacter).id,
    (value) => ({ avatarCharacter: value }),
  );
  const meta = heroMeta([name, title, character]);

  return (
    <section className="flex flex-col items-center gap-1 px-5 pt-2.5 text-center">
      <CharacterPicker
        status={bot.status}
        character={character.value}
        disabled={readOnly}
        onCharacter={(value) => void character.save(value)}
      />
      <TextSettingField
        label={<span className="sr-only">{t`Name`}</span>}
        field={name}
        labels={labels}
        meta={false}
        required
        maxLength={BOT_NAME_MAX_LENGTH}
        disabled={readOnly}
        dir="auto"
        className="mt-3 w-full gap-0"
        controlClassName={`${HERO_INPUT} text-title text-foreground md:text-title`}
      />
      <TextSettingField
        label={<span className="sr-only">{t`Title`}</span>}
        field={title}
        labels={labels}
        meta={false}
        maxLength={BOT_TITLE_MAX_LENGTH}
        disabled={readOnly}
        dir="auto"
        placeholder={t`What it does, in one line`}
        className="w-full gap-0"
        controlClassName={`${HERO_INPUT} text-meta text-muted-foreground md:text-meta`}
      />
      <SaveMeta
        state={meta?.state ?? IDLE}
        labels={labels}
        onRetry={() => void meta?.retry()}
        className="min-h-4"
      />
    </section>
  );
}

const IDLE: FieldSaveState<unknown> = { kind: "idle" };

/** The hero shares one meta line: a failure first, then a save in flight, then the latest save. */
type HeroField = Pick<FieldSave<unknown>, "state" | "retry">;

function heroMeta(fields: HeroField[]): HeroField | undefined {
  return (
    fields.find((field) => field.state.kind === "failed") ??
    fields.find((field) => field.state.kind === "saving") ??
    fields
      .filter((field) => field.state.kind === "saved")
      .sort((a, b) => savedAt(b.state) - savedAt(a.state))[0]
  );
}

function savedAt(state: FieldSaveState<unknown>): number {
  return state.kind === "saved" ? state.at : 0;
}
