"use strict";

/**
 * Automatic updates for the installed desktop app (electron-updater + GitHub Releases).
 *
 * Every release published by `npm run release` / the GitHub "Release desktop app" workflow uploads the installer and
 * `latest.yml` to https://github.com/akshayghugare/db-backup-system-desktop/releases (the `build.publish` setting in
 * package.json, which electron-builder also writes into the installed app as resources/app-update.yml).
 *
 *   - checks shortly after start and then every 30 minutes (and when asked);
 *   - tells the app window (banner with "Update Now") and shows a Windows notification once per new version;
 *   - "Update Now": downloads, then installs silently and restarts the app on the new version — nothing to reinstall;
 *   - the sign-in session, settings and logs are kept (the installer does not remove app data on updates).
 *
 * Only works in the installed (packaged) app; while developing, the status is "unsupported".
 */

const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const { app, Notification } = require("electron");

const FIRST_CHECK_MS = 8_000;
// Same place electron-builder publishes to (package.json → build.publish). Used if app-update.yml is missing.
const FEED = { provider: "github", owner: "akshayghugare", repo: "db-backup-system-desktop", releaseType: "release" };
const CHECK_EVERY_MS = 30 * 60_000;

class Updater extends EventEmitter {
  constructor({ logDir, beforeInstall }) {
    super();
    this.logDir = logDir;
    this.beforeInstall = beforeInstall;
    this.timer = null;
    this.notifiedVersion = null;
    this.installing = false;
    this.status = {
      state: "idle", // unsupported | idle | checking | up-to-date | available | downloading | downloaded | installing | error
      currentVersion: app.getVersion(),
      version: null,
      releaseDate: null,
      releaseNotes: null,
      percent: 0,
      bytesPerSecond: 0,
      transferred: 0,
      total: 0,
      error: null,
      checkedAt: null,
    };
    this.supported = app.isPackaged;
    if (!this.supported) {
      this.status.state = "unsupported";
      return;
    }

    // Loaded only in the installed app.
    const { autoUpdater } = require("electron-updater");
    this.autoUpdater = autoUpdater;
    autoUpdater.autoDownload = false; // the user decides with "Update Now"
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.allowPrerelease = false;
    autoUpdater.allowDowngrade = false;
    autoUpdater.logger = this.makeLogger();
    // Installer builds contain resources/app-update.yml; other packaged builds (e.g. --dir) use the same feed directly.
    if (!fs.existsSync(path.join(process.resourcesPath, "app-update.yml"))) autoUpdater.setFeedURL(FEED);

    autoUpdater.on("checking-for-update", () => this.set({ state: this.isBusy() ? this.status.state : "checking", error: null }));
    autoUpdater.on("update-not-available", () => this.set({ state: "up-to-date", version: null, checkedAt: new Date().toISOString() }));
    autoUpdater.on("update-available", (info) => {
      if (this.isBusy()) return;
      this.set({
        state: "available",
        version: info.version,
        releaseDate: info.releaseDate || null,
        releaseNotes: plainNotes(info.releaseNotes),
        checkedAt: new Date().toISOString(),
        error: null,
      });
      this.notify(info.version);
    });
    autoUpdater.on("download-progress", (progress) =>
      this.set({
        state: "downloading",
        percent: Math.round(progress.percent || 0),
        bytesPerSecond: progress.bytesPerSecond || 0,
        transferred: progress.transferred || 0,
        total: progress.total || 0,
      })
    );
    autoUpdater.on("update-downloaded", (info) => {
      this.set({ state: "downloaded", version: info.version, percent: 100 });
      // "Update Now" means: download AND install — so install straight away.
      void this.install();
    });
    autoUpdater.on("error", (error) => {
      this.installing = false;
      const wasDownloading = this.status.state === "downloading" || this.status.state === "installing";
      this.set({
        // Keep offering the update after a failed download; a failed check just shows the error.
        state: this.status.version ? "available" : "error",
        error: friendlyError(error, wasDownloading),
      });
    });
  }

  makeLogger() {
    const file = path.join(this.logDir, "updater.log");
    const write = (level) => (message) => {
      try {
        fs.appendFileSync(file, `[${new Date().toISOString()}] ${level} ${message}\n`);
      } catch {
        /* logging is best effort */
      }
    };
    return { info: write("INFO"), warn: write("WARN"), error: write("ERROR"), debug: () => undefined };
  }

  isBusy() {
    return ["downloading", "downloaded", "installing"].includes(this.status.state);
  }

  set(patch) {
    this.status = { ...this.status, ...patch };
    this.emit("status", this.status);
  }

  getStatus() {
    return this.status;
  }

  start() {
    if (!this.supported || this.timer) return;
    setTimeout(() => void this.check(), FIRST_CHECK_MS).unref?.();
    this.timer = setInterval(() => void this.check(), CHECK_EVERY_MS);
    this.timer.unref?.();
  }

  async check() {
    if (!this.supported) return this.status;
    if (this.isBusy()) return this.status;
    try {
      await this.autoUpdater.checkForUpdates();
    } catch (error) {
      this.set({ state: this.status.version ? "available" : "error", error: friendlyError(error, false) });
    }
    return this.status;
  }

  /** "Update Now": download (with progress), then install and restart. */
  async download() {
    if (!this.supported) return this.status;
    if (this.status.state === "downloaded") return this.install();
    if (this.isBusy()) return this.status;
    if (this.status.state !== "available") {
      await this.check();
      if (this.status.state !== "available") return this.status;
    }
    this.set({ state: "downloading", percent: 0, error: null });
    try {
      await this.autoUpdater.downloadUpdate();
    } catch (error) {
      this.set({ state: "available", error: friendlyError(error, true) });
    }
    return this.status;
  }

  async install() {
    if (!this.supported || this.installing) return this.status;
    this.installing = true;
    this.set({ state: "installing", error: null });
    try {
      // Save window size and stop the local service first, so the installer can replace every file.
      await this.beforeInstall?.();
    } catch {
      /* continue anyway */
    }
    // Silent install, then start the new version automatically.
    setImmediate(() => this.autoUpdater.quitAndInstall(true, true));
    return this.status;
  }

  notify(version) {
    if (this.notifiedVersion === version || !Notification.isSupported()) return;
    this.notifiedVersion = version;
    const notification = new Notification({
      title: "Update available",
      body: `DB Backup & Restore ${version} is ready to install. Open the app and click "Update Now".`,
      silent: false,
    });
    notification.on("click", () => this.emit("focus-request"));
    notification.show();
  }
}

const plainNotes = (notes) => {
  if (!notes) return null;
  const text = Array.isArray(notes) ? notes.map((item) => item.note || "").join("\n") : String(notes);
  // GitHub release notes arrive as HTML; keep plain text, short.
  return text
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim()
    .slice(0, 1500) || null;
};

const friendlyError = (error, downloading) => {
  const text = String(error?.message || error || "");
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ECONNRESET|net::ERR_|getaddrinfo|socket hang up/i.test(text)) {
    return downloading ? "The download was interrupted. Check your internet connection and click Update Now again." : "Could not check for updates — no internet connection.";
  }
  if (/sha512|checksum/i.test(text)) return "The downloaded update was damaged. Click Update Now to download it again.";
  if (/404|Cannot find latest/i.test(text)) return "No update information was found for this version yet. It will be checked again later.";
  return downloading ? "The update could not be downloaded. Click Update Now to try again." : "Could not check for updates. It will be checked again later.";
};

module.exports = { Updater };
