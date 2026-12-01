"use strict";

/**
 * A stable, anonymous id for this computer — the same after reinstalling the app — used by the website for license
 * activations ("computers per key") and the per-computer free-operation limit. Only a salted SHA-256 hash of the
 * operating system's machine id is ever sent.
 */

const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const readMachineId = () => {
  try {
    if (process.platform === "win32") {
      const out = execFileSync("reg", ["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid"], { encoding: "utf8", windowsHide: true, timeout: 5000 });
      return /MachineGuid\s+REG_\w+\s+([0-9a-f-]+)/i.exec(out)?.[1] ?? null;
    }
    if (process.platform === "darwin") {
      const out = execFileSync("ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"], { encoding: "utf8", timeout: 5000 });
      return /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(out)?.[1] ?? null;
    }
    for (const file of ["/etc/machine-id", "/var/lib/dbus/machine-id"]) {
      if (fs.existsSync(file)) return fs.readFileSync(file, "utf8").trim() || null;
    }
  } catch {
    /* fall back below */
  }
  return null;
};

/** Falls back to a random id kept in the app's data folder when the machine id cannot be read. */
const deviceId = (userData) => {
  let raw = readMachineId();
  if (!raw) {
    const file = path.join(userData, "device-id");
    try {
      raw = fs.readFileSync(file, "utf8").trim();
    } catch {
      raw = crypto.randomUUID();
      fs.mkdirSync(userData, { recursive: true });
      fs.writeFileSync(file, raw);
    }
  }
  return crypto.createHash("sha256").update(`db-backup-desktop:${raw}`).digest("hex").slice(0, 40);
};

const deviceName = () => `${os.hostname()} (${process.platform === "win32" ? "Windows" : process.platform === "darwin" ? "macOS" : "Linux"})`.slice(0, 120);

module.exports = { deviceId, deviceName };
