import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import type { AskBlock } from "../../src/components/AskCard";
import { AskCard } from "../../src/components/AskCard";
import "../../src/styles.css";

i18n.loadAndActivate({ locale: "en", messages: {} });

const pending: AskBlock = {
  kind: "ask",
  approvalEffectId: "effect-1",
  proposal: "channel",
  text: "Create channel?",
  detail: "name: Find a freelance designer",
  status: "pending",
  actions: [
    { id: "allow", label: "Create channel", outcome: "created" },
    { id: "deny", label: "Not now", outcome: "cancelled" },
  ],
  channel: {
    name: "Find a freelance designer",
    space: "Studio",
    section: "Projects",
    bots: [
      { id: "bot-2", name: "Scout" },
      { id: "bot-1", name: "Atlas" },
    ],
    brief:
      "Find a freelance brand designer for the spring relaunch.\nBudget under 4,000 EUR, start before March 15, remote is fine.",
  },
};

const CARDS: Array<[string, AskBlock]> = [
  ["pending", pending],
  [
    "created",
    {
      ...pending,
      status: "answered",
      answer: "allow",
      created: { kind: "channel", id: "group-1", label: "Find a freelance designer" },
    },
  ],
  ["not-now", { ...pending, status: "answered", answer: "deny" }],
];

createRoot(document.getElementById("root")!).render(
  <I18nProvider i18n={i18n}>
    <MemoryRouter initialEntries={["/app/bot-1"]}>
      <main className="mx-auto flex max-w-xl flex-col gap-4 bg-background p-4">
        {CARDS.map(([state, block]) => (
          <div key={state} data-testid={`channel-proposal-${state}`}>
            <AskCard
              block={block}
              canAnswer={true}
              onAnswer={async () => {}}
              messageId={state}
              botId="bot-1"
            />
          </div>
        ))}
      </main>
    </MemoryRouter>
  </I18nProvider>,
);
