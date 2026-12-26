/** Two rules of `apps/mobile/lib/dictation.ts`. Its other types bring React Native's globals, which
 * the shared code does not compile with. */
declare module "expo-dictation" {
  export function speechLocaleFor(
    requested: string,
    supported: readonly string[],
  ): string | undefined;
  export function requestedLocale(spokenLanguage: string | undefined): string;
}
