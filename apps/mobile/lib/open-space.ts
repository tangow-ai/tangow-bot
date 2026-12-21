import { Alert } from "react-native";
import { selectSpace } from "./api";
import { t } from "./i18n";

/** Switches to the chat's space when it is another one, then opens it. */
export async function openMobileSpace(spaceId: string | undefined, open: () => void) {
  if (spaceId && !(await selectSpace(spaceId))) {
    Alert.alert(t("Could not switch spaces"), t("Try again."));
    return;
  }
  open();
}
