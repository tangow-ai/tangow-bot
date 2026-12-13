import { SaveStoreProvider } from "@tangow/ui-web";
import type { ComponentType } from "react";
import { StrictMode, useEffect, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App, loadShellPage } from "./App";
import { DesktopUpdatesProvider } from "./components/DesktopUpdates";
import { I18nBootstrap } from "./components/I18nBootstrap";
import { applyUiDirection } from "./lib/apply-ui-direction";
import "./lib/bootstrap";
import { initialBootstrapTarget } from "./lib/bootstrap-target";
import { markAfterPaint, markOnce } from "./lib/performance";
import { installPreloadRecovery } from "./lib/preload-recovery";
import { saveStore } from "./lib/save-store";
import { applyUiAppearance, watchSystemAppearance } from "./lib/ui-appearance";
import { resolveUiLocale } from "./lib/ui-locale";
import "./styles.css";

markOnce("rk:renderer:module-evaluated");
installPreloadRecovery();
applyUiDirection(resolveUiLocale());
applyUiAppearance();

function PerformanceProbe() {
  useLayoutEffect(() => {
    markOnce("rk:renderer:first-react-commit");
    markAfterPaint("rk:renderer:first-react-painted");
  }, []);
  return null;
}

function AppearanceSync() {
  useEffect(() => watchSystemAppearance(), []);
  return null;
}

function mountApp(ShellPage?: ComponentType) {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <PerformanceProbe />
      <AppearanceSync />
      <I18nBootstrap>
        <BrowserRouter>
          <DesktopUpdatesProvider>
            <SaveStoreProvider store={saveStore}>
              <App ShellPage={ShellPage} />
            </SaveStoreProvider>
          </DesktopUpdatesProvider>
        </BrowserRouter>
      </I18nBootstrap>
    </StrictMode>,
  );
}

if (initialBootstrapTarget(window.location.pathname, Boolean(window.tangowDesktop))) {
  void loadShellPage().then(
    ({ default: ShellPage }) => mountApp(ShellPage),
    () => mountApp(),
  );
} else {
  mountApp();
}
