declare module "expo-endpoint" {
  export function normalizeApiBase(input: string): { url?: string; error?: string };
}
declare module "expo-access" {
  type Input = { clientId: string; clientSecret: string };
  export function resolveAccessInput(
    input: Input,
    stored: (Input & { origin: string }) | null,
    origin: string,
  ): Input | null;
}
