"use strict";

// Exposed only to the app's own startup screen. The web app loaded from the local agent (http://127.0.0.1)
// behaves exactly like the website — it only gets "desktopUpdates" below (the main process also checks the sender).
const { contextBridge, ipcRenderer } = require("electron");

if (window.location.protocol === "file:") {
  contextBridge.exposeInMainWorld("desktop", {
    getState: () => ipcRenderer.invoke("desktop:getState"),
    onState: (callback) => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on("desktop:state", listener);
      return () => ipcRenderer.removeListener("desktop:state", listener);
    },
    retry: () => ipcRenderer.invoke("desktop:retry"),
    openLogs: () => ipcRenderer.invoke("desktop:openLogs"),
  });
}

// App updates: status, "check now", "Update Now" (download → install → restart). Only on our own pages: the startup
// screen (file:) and the app served by the local agent on this computer.
const ownPage = window.location.protocol === "file:" || (window.location.protocol === "http:" && ["127.0.0.1", "localhost"].includes(window.location.hostname));
if (ownPage) {
  contextBridge.exposeInMainWorld("desktopUpdates", {
    getStatus: () => ipcRenderer.invoke("desktop:update:get"),
    check: () => ipcRenderer.invoke("desktop:update:check"),
    download: () => ipcRenderer.invoke("desktop:update:download"),
    install: () => ipcRenderer.invoke("desktop:update:install"),
    onStatus: (callback) => {
      const listener = (_event, status) => callback(status);
      ipcRenderer.on("desktop:update", listener);
      return () => ipcRenderer.removeListener("desktop:update", listener);
    },
  });

  // SQLite: pick a database file on this computer (only the chosen path is returned — the page never reads the file).
  contextBridge.exposeInMainWorld("desktopFiles", {
    pickDatabaseFile: (options) => ipcRenderer.invoke("desktop:files:pickDatabase", { mode: options?.mode === "save" ? "save" : "open" }),
  });
}
