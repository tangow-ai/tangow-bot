import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import type { ProductEvent } from "@tangow/contracts";
import type { ThreadEntries } from "@tangow/core";
import { applyEntryEvent, projectThreadView } from "@tangow/core";
import { createRoot } from "react-dom/client";
import { MessageView } from "../../src/pages/shell/message-view";
import "../../src/styles.css";

i18n.loadAndActivate({ locale: "en", messages: {} });
const root = createRoot(document.getElementById("root")!);
let thread: ThreadEntries = { entries: [], olderCursor: null, layer: new Map() };

window.addEventListener("thread-update", (event) => {
  thread = applyEntryEvent(thread, (event as CustomEvent<ProductEvent>).detail);
  const view = projectThreadView(thread.entries, { progress: thread.layer });
  root.render(
    <I18nProvider i18n={i18n}>
      <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-end gap-3 bg-background px-4 py-8 text-foreground">
        {view.rows.map(
          ({ item }) =>
            item.kind === "message" && (
              <MessageView
                key={item.id}
                artifactTarget={{ botId: "bot-1" }}
                chrome="row"
                message={item}
                inGroup={false}
                showAuthor={false}
                showAvatar={false}
                onOpenBot={() => undefined}
                peerBot={() => undefined}
                onRefresh={async () => undefined}
                onBotChanged={async () => undefined}
                onAddRoutine={() => undefined}
              />
            ),
        )}
      </main>
    </I18nProvider>,
  );
});
