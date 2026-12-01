"use strict";

/**
 * Desktop settings. The app holds NO database credentials: it talks to the website API (accounts, licenses,
 * billing, history) and only runs the copy itself on this computer.
 *
 *  - Built-in, read-only (config/defaults.json → resources/app/defaults.json at build time):
 *      apiUrl      the website backend, e.g. https://my-api.onrender.com
 *      websiteUrl  where people subscribe / manage their plan (defaults to apiUrl)
 *  - Per user (%APPDATA%\DB Backup & Restore\config.json): window size/position and the local port only.
 *    Removed on uninstall, so a reinstall starts fresh.
 */

const fs = require("node:fs");
const path = require("node:path");
const { app } = require("electron");

const DEFAULT_PORT = 47800;
const LANGUAGES = ["en", "ar", "hi"];
const THEMES = ["purple", "midnight", "white"];

/** Language + theme picked in the app (only known values are kept) — the startup screen uses them too. */
const cleanPreferences = (value = {}) => ({
  language: LANGUAGES.includes(value?.language) ? value.language : "en",
  theme: THEMES.includes(value?.theme) ? value.theme : "purple",
});

const configPath = () => path.join(app.getPath("userData"), "config.json");

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

/** https only, or http on this computer for local testing. Returns the origin or null. */
const normaliseServer = (value) => {
  try {
    const url = new URL(String(value || "").trim());
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol === "https:" || (url.protocol === "http:" && local)) return url.origin;
  } catch {
    /* not a URL */
  }
  return null;
};

const load = async (appRoot) => {
  const saved = readJson(configPath()) || {};
  const defaults = readJson(path.join(appRoot, "defaults.json")) || {};
  // "subscriptionServer" is the name older builds used for the same address.
  const apiUrl = normaliseServer(defaults.apiUrl || defaults.subscriptionServer);
  return {
    apiUrl,
    websiteUrl: normaliseServer(defaults.websiteUrl) || apiUrl,
    allowDockerLocalDb: defaults.allowDockerLocalDb === true,
    port: Number.isInteger(saved.port) ? saved.port : DEFAULT_PORT,
    window: saved.window ?? null,
    preferences: cleanPreferences(saved.preferences),
  };
};

const save = async (config) => {
  const data = { port: config.port, window: config.window ?? null, preferences: cleanPreferences(config.preferences) };
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  const temp = `${configPath()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(temp, configPath());
};

module.exports = { DEFAULT_PORT, cleanPreferences, configPath, load, save };
