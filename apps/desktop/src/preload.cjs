const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("tangowDesktop", {
  platform: process.platform,
  window: {
    close: () => ipcRenderer.invoke("desktop.window.close"),
    minimize: () => ipcRenderer.invoke("desktop.window.minimize"),
    toggleMaximize: () => ipcRenderer.invoke("desktop.window.toggleMaximize"),
    state: () => ipcRenderer.invoke("desktop.window.state"),
    onHidden: (listener) => {
      const handler = () => listener();
      ipcRenderer.on("desktop.window.hidden", handler);
      return () => {
        ipcRenderer.off("desktop.window.hidden", handler);
      };
    },
  },
  update: {
    state: () => ipcRenderer.invoke("desktop.update.state"),
    check: () => ipcRenderer.invoke("desktop.update.check"),
    download: () => ipcRenderer.invoke("desktop.update.download"),
    install: () => ipcRenderer.invoke("desktop.update.install"),
  },
  pageHead: {
    read: (url, id) => ipcRenderer.invoke("desktop.pageHead.read", url, id),
    cancel: (id) => ipcRenderer.invoke("desktop.pageHead.cancel", id),
  },
  oauth: {
    open: (url) => ipcRenderer.invoke("desktop.oauth.open", url),
    cancel: (url) => ipcRenderer.invoke("desktop.oauth.cancel", url),
    onCallback: (listener) => {
      // The IpcRendererEvent stays in the preload: the renderer only sees the code.
      const handler = (_event, callback) => listener(callback);
      ipcRenderer.on("desktop.oauth.callback", handler);
      return () => {
        ipcRenderer.off("desktop.oauth.callback", handler);
      };
    },
  },
  ...(process.platform === "darwin"
    ? {
        shortcut: {
          state: () => ipcRenderer.invoke("desktop.shortcut.state"),
          set: (accelerator) => ipcRenderer.invoke("desktop.shortcut.set", accelerator),
          onOpenPrimary: (listener) => {
            const handler = () => listener();
            ipcRenderer.on("desktop.shortcut.openPrimary", handler);
            // A press that opened the app came before this page could listen. It reaches the
            // listener even if a development re-subscription already let it go: taken once only.
            ipcRenderer.invoke("desktop.shortcut.takePending").then(
              (pending) => {
                if (pending) listener();
              },
              () => undefined,
            );
            return () => {
              ipcRenderer.off("desktop.shortcut.openPrimary", handler);
            };
          },
        },
        quickBar: {
          openInApp: () => ipcRenderer.invoke("desktop.quickBar.openInApp"),
          resize: (height) => ipcRenderer.invoke("desktop.quickBar.resize", height),
        },
        openMicrophoneSettings: () => ipcRenderer.invoke("desktop.microphoneSettings.open"),
        voicePill: {
          name: () => ipcRenderer.invoke("desktop.voicePill.name"),
          resize: (width, height) => ipcRenderer.invoke("desktop.voicePill.resize", width, height),
          openApp: () => ipcRenderer.invoke("desktop.voicePill.openApp"),
          onShown: (listener) => {
            const handler = (_event, shown) => listener(shown);
            ipcRenderer.on("desktop.voicePill.shown", handler);
            return () => {
              ipcRenderer.off("desktop.voicePill.shown", handler);
            };
          },
        },
      }
    : {}),
});
