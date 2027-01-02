import { ActionSheetIOS } from "react-native";
import type { MenuAction } from "./native-menu";

/** A menu's items where no SwiftUI menu can anchor to the trigger. */
export function presentIosActionSheet(actions: MenuAction[], cancel: string) {
  ActionSheetIOS.showActionSheetWithOptions(
    {
      options: [...actions.map(({ label }) => label), cancel],
      cancelButtonIndex: actions.length,
      destructiveButtonIndex: actions.flatMap(({ destructive }, index) =>
        destructive ? [index] : [],
      ),
    },
    (index) => actions[index]?.onPress(),
  );
}
