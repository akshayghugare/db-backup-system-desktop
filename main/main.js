"use strict";

/**
 * DB Backup & Restore — desktop app.
 *
 * The app has no database settings and holds no database credentials. It starts a small local agent
 * (the same backend code, in "agent mode") that:
 *   - runs backups & restores on this computer, so "Restore TO localhost" works, after the website approves each one;
 *   - forwards everything else — sign-in, registration, license keys, plans, billing, history, admin — to the
 *     website API, which is the single source of truth for accounts, licenses, subscriptions and usage.
 * The window shows the same web app as the website: sign in → activate (license key or free plan) → use.
 */

const fs = require("node:fs");
const path = require("node:path");
const { fileURLToPath } = require("node:url");
const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, screen, shell } = require("electron");

const { Backend } = require("./backend");
const config = require("./config");
const { deviceId, deviceName } = require("./device");
const { Updater } = require("./updater");

const APP_NAME = "DB Backup & Restore";
app.setName(APP_NAME);
if (process.platform === "win32") app.setAppUserModelId("com.dbbackup.desktop");

// Backend + built frontend: packaged → resources/app, development → db-backup-system-desktop/app.
const APP_ROOT = app.isPackaged ? path.join(process.resourcesPath, "app") : path.join(__dirname, "..", "app");
const RENDERER = path.join(__dirname, "..", "renderer");
const ICON = path.join(__dirname, "..", "build", "icon.png");
const LOG_DIR = path.join(app.getPath("userData"), "logs");

let settings = null;
let mainWindow = null;
let appOrigin = null;
let generation = 0;
const backend = new Backend({ appRoot: APP_ROOT, logDir: LOG_DIR });
// Set while an update is being installed: windows close and the app quits without the usual "save first" pauses.
let updating = false;

const updater = new Updater({
  logDir: LOG_DIR,
  beforeInstall: async () => {
    updating = true;
    await rememberPreferences().catch(() => undefined);
    await rememberBounds();
    await backend.stop();
  },
});

/** State shown on the startup screen. phase: starting | waiting | error | ready */
let state = { phase: "starting", title: "Starting", message: "Starting…", detail: null, step: 0 };

const setState = (next) => {
  state = { ...state, detail: null, ...next };
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("desktop:state", state);
};

/** True only for our own local startup page — never for the web app or anything remote. */
const isRendererUrl = (url) => {
  try {
    if (!String(url).startsWith("file:")) return false;
    const file = path.resolve(fileURLToPath(url)).toLowerCase();
    return file.startsWith(path.resolve(RENDERER).toLowerCase() + path.sep);
  } catch {
    return false;
  }
};
const fromRenderer = (event) => isRendererUrl(event.senderFrame?.url || "");
/** The startup screen or the app itself (served by the local agent) — never anything remote. */
const fromOwnPage = (event) => {
  const url = event.senderFrame?.url || "";
  return isRendererUrl(url) || Boolean(appOrigin && (url === appOrigin || url.startsWith(`${appOrigin}/`)));
};

/* ------------------------------------------------------------------ */
/* Window                                                              */
/* ------------------------------------------------------------------ */

const restoreBounds = () => {
  const saved = settings?.window;
  const area = screen.getPrimaryDisplay().workAreaSize;
  const width = Math.min(saved?.width ?? 1440, area.width);
  const height = Math.min(saved?.height ?? 920, area.height);
  const visible =
    saved && Number.isInteger(saved.x) && screen.getAllDisplays().some(({ bounds: b }) => saved.x >= b.x - 50 && saved.x < b.x + b.width && saved.y >= b.y - 50 && saved.y < b.y + b.height);
  return { width, height, ...(visible ? { x: saved.x, y: saved.y } : {}) };
};

const rememberBounds = () => {
  if (!mainWindow || mainWindow.isDestroyed() || !settings) return Promise.resolve();
  const maximized = mainWindow.isMaximized();
  const bounds = maximized ? mainWindow.getNormalBounds() : mainWindow.getBounds();
  settings.window = { ...bounds, maximized };
  return config.save(settings).catch(() => undefined); // not critical
};

/** Reads the language/theme the user picked in the app (its own browser storage) so the startup screen matches next time. */
const rememberPreferences = async () => {
  if (!mainWindow || mainWindow.isDestroyed() || !settings || !appOrigin) return;
  if (!mainWindow.webContents.getURL().startsWith(appOrigin)) return;
  const read = mainWindow.webContents.executeJavaScript(
    'JSON.stringify({ language: localStorage.getItem("db-backup-local:language"), theme: localStorage.getItem("db-backup-local:theme") })',
    true
  );
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), 1500));
  const raw = await Promise.race([read, timeout]).catch(() => null);
  if (raw) settings.preferences = config.cleanPreferences(JSON.parse(raw));
};

const createMainWindow = () => {
  mainWindow = new BrowserWindow({
    ...restoreBounds(),
    minWidth: 1024,
    minHeight: 680,
    show: false,
    title: APP_NAME,
    icon: ICON,
    backgroundColor: { midnight: "#070b14", white: "#f6f5fb" }[settings?.preferences?.theme] || "#0b0814",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      // Keep polling job progress (and the % in the title bar) while the window is minimized or behind others.
      backgroundThrottling: false,
    },
  });
  if (settings?.window?.maximized) mainWindow.maximize();

  mainWindow.once("ready-to-show", () => mainWindow.show());
  let saved = false;
  mainWindow.on("close", (event) => {
    if (saved || updating) return;
    // Save the window size and the chosen language/theme first, then close for real.
    event.preventDefault();
    saved = true;
    rememberPreferences()
      .catch(() => undefined)
      .then(() => rememberBounds())
      .finally(() => mainWindow && !mainWindow.isDestroyed() && mainWindow.close());
  });
  mainWindow.on("closed", () => (mainWindow = null));
  mainWindow.on("page-title-updated", (event, title) => {
    // Keep the app name in the title bar; the web app adds progress like "45% · Copying…".
    event.preventDefault();
    mainWindow.setTitle(title.includes("Copying") || title.startsWith("✓") || title.startsWith("✕") ? `${title.split(" — ")[0]} — ${APP_NAME}` : APP_NAME);
  });

  const contents = mainWindow.webContents;
  // Only our startup screen and the local app may load in this window; everything else (Stripe, the website)
  // opens in the browser.
  contents.on("will-navigate", (event, url) => {
    if (isRendererUrl(url) || (appOrigin && url.startsWith(`${appOrigin}/`))) return;
    event.preventDefault();
    if (/^https?:/i.test(url)) void shell.openExternal(url);
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  contents.on("did-fail-load", (_event, code, description, url) => {
    if (appOrigin && url.startsWith(appOrigin) && code !== -3) {
      setState({ phase: "error", title: "Could not open the app", message: `The window could not load ${url}: ${description}.`, step: 2 });
      showStartupScreen();
    }
  });
};

const showStartupScreen = () => {
  if (!mainWindow) return;
  const current = mainWindow.webContents.getURL();
  const prefs = config.cleanPreferences(settings?.preferences);
  if (!isRendererUrl(current)) void mainWindow.loadFile(path.join(RENDERER, "splash.html"), { query: { lang: prefs.language, theme: prefs.theme } });
  else mainWindow.webContents.send("desktop:state", state);
};

/* ------------------------------------------------------------------ */
/* Local agent lifecycle                                               */
/* ------------------------------------------------------------------ */

const boot = async () => {
  const myGeneration = ++generation;
  const isCurrent = () => myGeneration === generation;
  appOrigin = null;
  settings = await config.load(APP_ROOT);
  showStartupScreen();

  if (!settings.apiUrl) {
    setState({
      phase: "error",
      title: "This copy of the app is not configured",
      message: "It does not know the address of the DB Backup & Restore server. Download the app again from the website.",
      detail: 'Build setting missing: "apiUrl" in db-backup-system-desktop/config/defaults.json.',
      step: 0,
    });
    return;
  }

  setState({ phase: "starting", title: "Starting", message: "Starting the app on this computer…", step: 0 });
  try {
    await backend.stop();
    appOrigin = await backend.start({
      port: settings.port,
      apiUrl: settings.apiUrl,
      websiteUrl: settings.websiteUrl,
      allowDockerLocalDb: settings.allowDockerLocalDb,
      deviceId: deviceId(app.getPath("userData")),
      deviceName: deviceName(),
    });
  } catch (error) {
    setState({ phase: "error", title: "Could not start", message: error.message, step: 0 });
    return;
  }
  if (!isCurrent()) return;

  const host = new URL(settings.apiUrl).host;
  setState({ phase: "starting", title: "Connecting", message: `Connecting to ${host}…`, step: 1 });
  const healthy = await backend.waitUntilHealthy((body) => {
    if (!isCurrent() || !body) return;
    setState({ phase: "waiting", title: "Waiting for the server", message: "Retrying automatically…", detail: body.message, step: 1 });
  }, isCurrent);
  if (!healthy || !isCurrent()) return;

  setState({ phase: "ready", title: "Ready", message: "Opening the app…", step: 2 });
  await mainWindow?.loadURL(`${appOrigin}/`);
};

const restart = () => void boot();

backend.on("crash", ({ code, tail }) => {
  appOrigin = null;
  setState({
    phase: "error",
    title: "The app stopped",
    message: `The app's local service stopped unexpectedly${code !== null && code !== undefined ? ` (exit code ${code})` : ""}.`,
    detail: tail.slice(-12).join("\n") || null,
    step: 1,
  });
  showStartupScreen();
});

/* ------------------------------------------------------------------ */
/* IPC (startup screen only)                                           */
/* ------------------------------------------------------------------ */

const guard = (handler) => (event, ...args) => {
  if (!fromRenderer(event)) throw new Error("Not allowed");
  return handler(...args);
};

ipcMain.handle("desktop:getState", guard(() => state));
ipcMain.handle("desktop:retry", guard(() => restart()));
ipcMain.handle("desktop:openLogs", guard(() => shell.openPath(LOG_DIR)));

/* ------------------------------------------------------------------ */
/* Updates (startup screen and the app window)                         */
/* ------------------------------------------------------------------ */

const updateGuard = (handler) => (event, ...args) => {
  if (!fromOwnPage(event)) throw new Error("Not allowed");
  return handler(...args);
};
ipcMain.handle("desktop:update:get", updateGuard(() => updater.getStatus()));
ipcMain.handle("desktop:update:check", updateGuard(() => updater.check()));
ipcMain.handle("desktop:update:download", updateGuard(() => updater.download()));
ipcMain.handle("desktop:update:install", updateGuard(() => updater.install()));

/* ------------------------------------------------------------------ */
/* SQLite file picker (the app window)                                 */
/* ------------------------------------------------------------------ */

const SQLITE_FILTERS = [
  { name: "SQLite database", extensions: ["db", "sqlite", "sqlite3", "db3", "s3db", "sl3"] },
];

// "open": an existing file (Backup FROM, or an existing Restore TO); "save": a file that may not exist yet (Restore TO).
// Returns the chosen path, or null when the dialog is cancelled.
ipcMain.handle(
  "desktop:files:pickDatabase",
  updateGuard(async (options) => {
    const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    if (options?.mode === "save") {
      const result = await dialog.showSaveDialog(parent, {
        title: "Restore TO — SQLite database file",
        buttonLabel: "Use this file",
        filters: SQLITE_FILTERS,
        properties: ["createDirectory", "showOverwriteConfirmation"],
      });
      return result.canceled || !result.filePath ? null : result.filePath;
    }
    const result = await dialog.showOpenDialog(parent, {
      title: "Choose a SQLite database file",
      filters: [...SQLITE_FILTERS, { name: "All files", extensions: ["*"] }],
      properties: ["openFile"],
    });
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0];
  })
);

updater.on("status", (status) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("desktop:update", status);
});
updater.on("focus-request", () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

const checkForUpdatesFromMenu = async () => {
  if (!updater.supported) {
    void dialog.showMessageBox(mainWindow, { type: "info", title: "Updates", message: "Updates are only available in the installed app." });
    return;
  }
  const status = await updater.check();
  if (status.state === "up-to-date") {
    void dialog.showMessageBox(mainWindow, { type: "info", title: "Updates", message: `You have the latest version (${app.getVersion()}).` });
  } else if (status.state === "error") {
    void dialog.showMessageBox(mainWindow, { type: "warning", title: "Updates", message: status.error || "Could not check for updates." });
  }
  // "available": the app window shows the update banner with "Update Now".
};

/* ------------------------------------------------------------------ */
/* Menu (hidden; press Alt to show)                                    */
/* ------------------------------------------------------------------ */

const buildMenu = () =>
  Menu.buildFromTemplate([
    {
      label: "App",
      submenu: [
        { label: "Restart", click: restart },
        { label: "Open logs folder", click: () => void shell.openPath(LOG_DIR) },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "View",
      submenu: [
        { label: "Reload", accelerator: "CmdOrCtrl+R", click: () => (appOrigin ? mainWindow?.webContents.reload() : restart()) },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
        { role: "toggleDevTools" },
      ],
    },
    {
      label: "Help",
      submenu: [
        { label: "Check for updates…", click: () => void checkForUpdatesFromMenu() },
        { type: "separator" },
        {
          label: `About ${APP_NAME}`,
          click: () =>
            void dialog.showMessageBox(mainWindow, {
              type: "info",
              title: `About ${APP_NAME}`,
              message: `${APP_NAME} ${app.getVersion()}`,
              detail:
                `Electron ${process.versions.electron} · Node ${process.versions.node}\n` +
                `Server: ${settings?.apiUrl ?? "not configured"}\n` +
                `Local app: ${appOrigin ?? "not running"}\nLogs: ${LOG_DIR}`,
            }),
        },
      ],
    },
  ]);

/* ------------------------------------------------------------------ */
/* App lifecycle                                                       */
/* ------------------------------------------------------------------ */

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    nativeTheme.themeSource = "dark";
    Menu.setApplicationMenu(buildMenu());
    fs.mkdirSync(LOG_DIR, { recursive: true });
    settings = await config.load(APP_ROOT);
    createMainWindow();
    void boot();
    updater.start();
  });

  app.on("window-all-closed", () => app.quit());

  let quitting = false;
  app.on("before-quit", (event) => {
    if (quitting || updating) return;
    event.preventDefault();
    quitting = true;
    Promise.allSettled([rememberBounds(), backend.stop()]).finally(() => app.quit());
  });
}
