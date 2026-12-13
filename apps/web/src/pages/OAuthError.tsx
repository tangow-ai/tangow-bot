import { OAuthTerminal } from "./OAuthScreens";

/** Where the auth server sends a failure it cannot return to the app. Its query is ignored. */
export function OAuthErrorPage() {
  return <OAuthTerminal />;
}
