# DB Backup & Restore — Desktop app

The desktop app is **the same app as the website**: same login, registration, admin console, user approvals, backup & restore page and history, with the same look. The only difference is where the backend runs:

| | Website (Render) | Desktop app |
| --- | --- | --- |
| Backend runs on | Render's server | **your own computer** (inside the app) |
| Restore TO **Local database** (`localhost`) | ✗ not possible (Render can't reach your PC) | ✓ works |
| Restore TO **Deployed database** (staging / production) | ✓ works | ✓ works |
| Users, approvals, history | app database (e.g. Aiven) | **the same** app database, so both stay in sync |

## How the three folders fit together

```
db-backup-local/
├─ db-backup-system-bakcend/    ← backend (deployed to Render, unchanged)
├─ db-backup-system-frontend/   ← website (deployed to Render, unchanged)
└─ db-backup-system-desktop/    ← this folder: only the Electron wrapper
```

The desktop folder holds no copy of the app code. `npm run build:app` builds it from the other two folders:
- backend → `app/backend` (source + production dependencies, **never your `.env`**)
- frontend → `app/frontend/dist` (fresh build)

So whenever you change the website or backend, rebuild the desktop app and it picks up the change.

It's kept as a separate folder because Electron is about 200 MB. Putting it in the backend or frontend would make every Render deploy download it.

---

## For users: install & use

### Install (Windows)
1. Run **`DB-Backup-Restore-Setup-1.0.0.exe`**.
2. Windows SmartScreen may say *"Windows protected your PC"*, because the installer isn't code-signed. Click **More info → Run anyway**.
3. Choose the install folder and finish. A **DB Backup & Restore** shortcut appears on the desktop and in the Start menu.

You don't need Node.js or anything else. The app contains everything.

### First start: sign in and activate
There are **no database settings** in the app — it uses your account on the website.
1. **Sign in** with your website account, or **Create one** (new accounts may need an admin's approval).
2. The **Activate** screen appears: enter your **license key** (from *Plans & billing → License key* on the website), or **Start free plan** (3 free operations).

### Use
1. Sign in (and activate, the first time on this computer).
2. **Backup FROM**: your staging/source database (e.g. Aiven), with SSL **on**.
3. **Restore TO**: first choose **Restore into**:
   - **Local database**: a database on this computer, host `localhost`, SSL **off**.
   - **Deployed database**: staging, production or any other server, with SSL usually **on**. This replaces that database's data for everyone using it, so the app asks for an extra confirmation, *"This is a deployed database"*, before it runs.

   Click **Test connection** to check it.
4. Choose all tables or only some, type the destination name to confirm (and tick the deployed confirmation if needed), then click **Backup & Restore**.
5. Watch the live progress. Each step, the current table, the rows and bytes copied and the speed are shown, and the % also appears in the window title.

Admins also get **Users & access** in the sidebar to approve or reject accounts. Approvals are shared with the website.

### Menu
The menu bar is hidden; press **Alt** to show it.
- **App → Restart**, **App → Open logs folder**
- **View → Reload** (`Ctrl+R`), zoom, full screen

| What | Where |
| --- | --- |
| Window size / local port | `%APPDATA%DB Backup & Restoreconfig.json` (no credentials are stored) |
| Logs | `%APPDATA%DB Backup & Restorelogsackend.log` |

### Troubleshooting
| Message | Fix |
| --- | --- |
| *Waiting for the server / Cannot reach …* | Check your internet connection. The app retries automatically. |
| *License key … expired / revoked / already registered / too many computers* | The message says what to do; manage your key in *Plans & billing* on the website. |
| *Free operations used up* | Free operations are counted per account and per computer on the server; subscribe to Premium. |
| Restore TO *connection refused* | Your local PostgreSQL isn't running, or the port is wrong. |
| Anything else | **App → Open logs folder** and check `backend.log`. |

**Uninstall:** *Settings → Apps → DB Backup & Restore → Uninstall* removes the app **and** its data folder (sign-in session, logs), so a reinstall starts fresh. Your account, plan, free operations and license activations live on the server and are not affected.

---

## For developers: build

Requirements: Node.js 22+, with the three folders side by side and `npm install` done in the backend and frontend.

```bash
cd db-backup-system-desktop
npm install           # once
npm start             # build app/ from the backend + frontend source, then open the app
npm run dist          # build the Windows installer → release/DB-Backup-Restore-Setup-<version>.exe
npm run dist:dir      # unpacked app only (faster) → release/win-unpacked/
```

Bump `"version"` in `package.json` before building a release you hand out.

### Publish a release (powers the website's "Download desktop app" button)
The website's **Desktop app** button, the download button in the *"restore not possible"* banner, and the link on the login page all download **directly from your website**: `https://<your-backend>/api/desktop/download`. Visitors never see or visit GitHub.

How it works: the installer (about 120 MB) is too big for git (100 MB limit) and for Render's disk (wiped on every deploy). So it's *stored* as a GitHub Release asset, and your backend streams it to the visitor with `Content-Disposition: attachment`. The backend always fetches `releases/latest/download/DB-Backup-Restore-Setup.exe`, so publishing a new release updates the website download automatically. Until a release exists, the website says *"not available yet"* instead of showing an error.

**One-time setup**
1. Create a **public** GitHub repository named `db-backup-system-desktop`. It must be public, or visitors can't download the file. Push this folder to it; `app/`, `release/` and `config/defaults.json` are already git-ignored.
2. Create a GitHub token: *Settings → Developer settings → Fine-grained token* with **Contents: Read and write** on that repository.

**Every release**
```powershell
# bump "version" in package.json first, e.g. 1.0.1
$env:GH_TOKEN = "<your token>"
npm run release
```

This builds the installer from the current backend and frontend code and uploads it to a new GitHub Release. The website button serves it straight away.

To do it by hand instead, run `npm run dist`, then on GitHub go to *Releases → Draft a new release*, attach `release/DB-Backup-Restore-Setup.exe` (keep that exact file name), and publish.

> To use a different repository, change `owner` / `repo` under `build.publish` in `package.json` **and** `INSTALLER_SOURCE_URL` in `db-backup-system-bakcend/src/controllers/desktop.controller.js`.

### Build configuration (`config/defaults.json`)
Copy `config/defaults.example.json` to `config/defaults.json` and set the website backend:
```json
{ "apiUrl": "https://<your-api>", "websiteUrl": "https://<your-website>", "allowDockerLocalDb": false }
```
It contains **no database details** — the build refuses a `"db"` block. The app database is configured only on the server (`.env`).

### How it works
- `main/main.js` creates the window, shows the startup screen, the menu and security rules. The window only loads the local app; external links (website, Stripe) open in your browser.
- `main/backend.js` starts `app/backend/src/server.js` in **agent mode** (`AGENT_REMOTE_URL`) on `127.0.0.1:47800` with a hashed machine id (`main/device.js`). It has no database settings.
- The agent serves the website's UI. Backups & restores run on this computer after the website approves each one (plan, license, free operations); everything else (sign-in, licenses, billing, history, admin) is forwarded to the website API.
- `renderer/` holds the startup screen.
