/** `welcome` opens the app without a session; the others are the auth forms. */
export type AuthMode = "welcome" | "in" | "up" | "forgot";

export const explicitSignInRoute = {
  pathname: "/sign-in",
  params: { mode: "in" },
} as const;

export function initialAuthMode(requestedMode?: string | string[]): AuthMode {
  return requestedMode === "in" ? "in" : "welcome";
}
