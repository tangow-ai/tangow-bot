declare function translate(key: string, values: Record<string, string | number>): string;
declare function language(): string;
export function t(key: string, values: Record<string, string | number> = {}) {
  return translate(key, values);
}
export function dateLocale() {
  const code = language();
  return code === "en" ? "en-US" : code;
}
export const dateLocaleForUi = dateLocale;
export function getActiveUiLocale() {
  return language();
}
