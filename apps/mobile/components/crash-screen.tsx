import { reloadAppAsync } from "expo";
import { View } from "react-native";
import { mobileTokens } from "../lib/appearance";
import { useI18n } from "../lib/i18n";
import { LoadFailure } from "./load-failure";

/** Takes the place of the app when drawing it fails, which would otherwise close it. */
export function CrashScreen({ error }: { error: Error }) {
  const { t } = useI18n();
  return (
    <View accessibilityRole="alert" style={{ flex: 1, backgroundColor: mobileTokens().background }}>
      <LoadFailure
        sentence={t("Yikes, this screen just crashed")}
        action={t("Reload")}
        busy={false}
        onRetry={() => void reloadAppAsync()}
        detail={String(error)}
        bottomInset={0}
      />
    </View>
  );
}
