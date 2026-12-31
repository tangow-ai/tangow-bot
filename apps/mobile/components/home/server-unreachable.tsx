import { View } from "react-native";
import { useI18n } from "../../lib/i18n";
import { LoadFailure, LoadFailureLine } from "../load-failure";
import { useInbox } from "./inbox-provider";
import { useTabBarClearance } from "./tab-bar";

/** Over a tab with nothing to show, while the server cannot be reached. */
export function ServerUnreachable() {
  const { t } = useI18n();
  const { unreachable, spaces, retrying, retryInbox } = useInbox();
  const clearance = useTabBarClearance();
  if (!unreachable || spaces.length > 0) return null;
  return (
    <LoadFailure
      sentence={t("Oh no, can't reach the server")}
      busy={retrying}
      onRetry={() => void retryInbox()}
      detail={unreachable}
      bottomInset={clearance}
    />
  );
}

/** Above what the tab already shows, which stays readable while the server cannot be reached. */
export function ServerUnreachableLine({
  gapBelow = 0,
}: {
  /** For content that brings no space of its own above it. */
  gapBelow?: number;
}) {
  const { t } = useI18n();
  const { unreachable, spaces, retrying, retryInbox } = useInbox();
  if (!unreachable || spaces.length === 0) return null;
  return (
    <View style={{ paddingBottom: gapBelow }}>
      <LoadFailureLine
        sentence={t("Oh no, can't reach the server")}
        busy={retrying}
        onRetry={() => void retryInbox()}
      />
    </View>
  );
}
