declare module "expo-thread-menu" {
  export function threadBotActions(
    shared: boolean,
    handlers: Record<string, () => string>,
  ): { label: string; destructive?: boolean; onPress: () => string }[];
}
declare module "expo-peer-card" {
  export function botMessageCard(
    item: Extract<import("@tangow/contracts").ThreadItem, { kind: "botMessage" }>,
  ): {
    label: string;
    muted: boolean;
    peerThread: null | { params: { botId: string; name: string; messageId?: string } };
  };
}
