// As with dictation, leave React Native globals out of the engine type check.
declare module "expo-app-connect" {
  export function appConnectPresentation(
    block: Extract<import("@tangow/contracts").MessageBlock, { kind: "app_connect" }>,
  ): {
    title: string;
    description: string;
    showAuthorize: boolean;
    actionLabel: string;
    hint: string | null;
    connected: boolean;
  };
}
