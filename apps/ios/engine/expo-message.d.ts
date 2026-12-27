declare module "expo-thread-menu" {
  export function threadBotActions(
    shared: boolean,
    handlers: Record<string, () => string>,
  ): { label: string; destructive?: boolean; onPress: () => string }[];
}
