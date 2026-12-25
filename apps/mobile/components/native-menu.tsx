import {
  Button,
  Divider,
  Host,
  Menu,
  Picker,
  RNHostView,
  Text as SwiftText,
} from "@expo/ui/swift-ui";
import { clipShape, disabled as disabledWhen, pickerStyle, tag } from "@expo/ui/swift-ui/modifiers";
import type { NativeStackHeaderItem } from "expo-router";
import type { ReactElement, ReactNode } from "react";
import type {
  AccessibilityActionEvent,
  AccessibilityActionInfo,
  PressableProps,
} from "react-native";
import { Platform, Pressable, View } from "react-native";
import { presentAndroidActionSheet } from "../lib/android-action-sheet";
import { useI18n } from "../lib/i18n";
import { useResolvedAppearance } from "../lib/native";
import type { MenuAction } from "../lib/native-menu";
import { headerMenuItems, splitMenuActions } from "../lib/native-menu";
import { NativeSymbol } from "./native-symbol";

/** `news` marks an option with something new for this person: a small dot after its label. */
type MenuOption = { value: string; label: string; news?: boolean };

function optionLabel(option: MenuOption) {
  return option.news ? `${option.label} •` : option.label;
}

type NativeMenuProps = {
  children: ReactNode;
  /** Heads the Android sheet; the iOS menu anchors to its trigger and needs none. */
  title?: string;
  disabled?: boolean;
  onPrimaryAction?: () => void;
  /** Sizes the iOS menu to its trigger in both axes; the default fills the width, for rows. */
  compact?: boolean;
  /** iOS, for a square `compact` trigger: clips it to a circle, so the menu settles back into it. */
  round?: boolean;
  /** Replaces the Android action sheet, for a trigger that keeps its own dialog there. */
  onAndroidOpen?: () => void;
  style?: PressableProps["style"];
  /** Android only: widens the touch target. */
  hitSlop?: PressableProps["hitSlop"];
  accessibilityLabel?: string;
  accessibilityValue?: string;
  /** For a trigger that folds something: announces open or closed. */
  accessibilityExpanded?: boolean;
  /** VoiceOver and TalkBack alternatives to the menu's own items. */
  accessibilityActions?: AccessibilityActionInfo[];
  onAccessibilityAction?: (event: AccessibilityActionEvent) => void;
} & (
  | { actions: MenuAction[] }
  | {
      options: MenuOption[];
      selected: string;
      onSelect: (value: string) => void;
      /** Follow the options, set apart by a divider on iOS. */
      actions?: MenuAction[];
    }
);

/**
 * Wraps an in-body trigger. iOS opens a native menu anchored to it; Android opens an action sheet.
 */
export function NativeMenu(props: NativeMenuProps) {
  return Platform.OS === "ios" ? <IosMenu {...props} /> : <AndroidMenu {...props} />;
}

function IosMenu(props: NativeMenuProps) {
  const { children, disabled, onPrimaryAction, accessibilityLabel, accessibilityValue } = props;
  const matchContents = props.compact ? true : { vertical: true };
  const colorScheme = useResolvedAppearance();
  const style = typeof props.style === "function" ? props.style({ pressed: false }) : props.style;
  return (
    // React Native lays the menu out: SwiftUI must not lift its label away from the keyboard too.
    <Host colorScheme={colorScheme} matchContents={matchContents} ignoreSafeArea="keyboard">
      <Menu
        label={
          <RNHostView matchContents={matchContents}>
            <View
              accessible
              accessibilityRole="button"
              accessibilityLabel={accessibilityLabel}
              accessibilityValue={accessibilityValue ? { text: accessibilityValue } : undefined}
              accessibilityState={{ disabled: !!disabled, expanded: props.accessibilityExpanded }}
              accessibilityActions={props.accessibilityActions}
              onAccessibilityAction={props.onAccessibilityAction}
              style={style}
            >
              {children}
            </View>
          </RNHostView>
        }
        onPrimaryAction={onPrimaryAction}
        modifiers={[disabledWhen(!!disabled), ...(props.round ? [clipShape("circle")] : [])]}
      >
        {"options" in props ? (
          <>
            {props.options.length > 0 ? <ValueItems {...props} /> : null}
            {props.options.length > 0 && props.actions?.length ? <Divider /> : null}
            {props.actions?.length ? <ActionItems actions={props.actions} /> : null}
          </>
        ) : (
          <ActionItems actions={props.actions} />
        )}
      </Menu>
    </Host>
  );
}

function ActionItems({ actions }: { actions: MenuAction[] }): ReactElement {
  const { regular, destructive } = splitMenuActions(actions);
  return (
    <>
      {regular.map((action) => (
        <Button
          key={action.label}
          label={action.label}
          systemImage={action.systemImage}
          onPress={action.onPress}
        />
      ))}
      {regular.length && destructive.length ? <Divider /> : null}
      {destructive.map((action) => (
        // biome-ignore lint/a11y/useValidAriaRole: SwiftUI button role, not an ARIA role
        <Button
          key={action.label}
          role="destructive"
          label={action.label}
          onPress={action.onPress}
        />
      ))}
    </>
  );
}

function ValueItems({
  options,
  selected,
  onSelect,
}: {
  options: MenuOption[];
  selected: string;
  onSelect: (value: string) => void;
}): ReactElement {
  return (
    <Picker
      key={selected}
      selection={selected}
      onSelectionChange={onSelect}
      modifiers={[pickerStyle("inline")]}
    >
      {options.map((option) => (
        <SwiftText key={option.value} modifiers={[tag(option.value)]}>
          {optionLabel(option)}
        </SwiftText>
      ))}
    </Picker>
  );
}

function AndroidMenu(props: NativeMenuProps) {
  const { children, title, disabled, onPrimaryAction, onAndroidOpen, style, hitSlop } = props;
  const present = useActionSheet(title);
  const actions: MenuAction[] =
    "options" in props
      ? [
          ...props.options.map((option) => ({
            label: optionLabel(option),
            onPress: () => props.onSelect(option.value),
          })),
          ...(props.actions ?? []),
        ]
      : props.actions;
  const open = onAndroidOpen ?? (() => present(actions));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityValue={props.accessibilityValue ? { text: props.accessibilityValue } : undefined}
      accessibilityState={{ disabled: !!disabled, expanded: props.accessibilityExpanded }}
      accessibilityActions={props.accessibilityActions}
      onAccessibilityAction={props.onAccessibilityAction}
      disabled={disabled}
      hitSlop={hitSlop}
      onPress={onPrimaryAction ?? open}
      onLongPress={onPrimaryAction ? open : undefined}
      style={style}
    >
      {children}
    </Pressable>
  );
}

function useActionSheet(title?: string) {
  const { t } = useI18n();
  return (actions: MenuAction[]) =>
    presentAndroidActionSheet({
      title,
      actions: actions.map(({ label, onPress, destructive }) => ({
        text: label,
        onPress,
        destructive,
      })),
      cancel: t("Cancel"),
      more: t("More"),
    });
}

/**
 * The header's `⋯`. iOS opens a native menu from the bar item; Android shows a button that opens an
 * action sheet.
 */
export function useHeaderMenu(label: string, actions: MenuAction[]) {
  const present = useActionSheet();
  return {
    unstable_headerRightItems: (): NativeStackHeaderItem[] => [
      {
        type: "menu",
        label,
        icon: { type: "sfSymbol", name: "ellipsis" },
        menu: { items: headerMenuItems(actions) },
      },
    ],
    headerRight: () => <MoreButton label={label} onPress={() => present(actions)} />,
  };
}

function MoreButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={10} onPress={onPress}>
      <NativeSymbol ios="ellipsis" android="ellipsis-horizontal" size={20} />
    </Pressable>
  );
}
