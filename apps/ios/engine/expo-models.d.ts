declare module "expo-decision" {
  export function decisionModelValue(
    config: import("@tangow/contracts").SpaceDecisionConfig | null,
    catalog: import("@tangow/contracts").ModelCatalogEntry[],
  ): string;
}
declare module "expo-thinking" {
  export function thinkingLevelLabel(level: import("@tangow/contracts").ThinkingLevel): string;
}
