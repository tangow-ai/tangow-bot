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

declare module "expo-computer" {
  type Status = import("@tangow/contracts").ComputerStatus;
  export function computerLabel(mode: Status["mode"], name: string): string;
  export function controlLabel(status: Status, name: string, id: string): string;
  export function previewPlaceholder(
    state: string,
    boot: boolean,
    name: string,
    mode: Status["mode"],
  ): string;
}
declare module "expo-thread-menu" {
  export function computerScreenControls(
    shared: boolean,
    status: import("@tangow/contracts").ComputerStatus,
  ): { takeControl: boolean; modePicker: boolean };
}
