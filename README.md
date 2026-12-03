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

### Automatic updates (installed apps)
The installed app updates itself from this repository's GitHub Releases (`main/updater.js`, electron-updater):
- It checks shortly after start and then every 30 minutes (also *Help → Check for updates…*).
- When a newer release exists, the app shows **Update available → Update Now** and a Windows notification.
- **Update Now** downloads the update (with progress), installs it silently and restarts on the new version. The sign-in session, settings and logs are kept.
- **Later** keeps the reminder *"Please update your app to continue using the latest features."* on screen, and the full prompt comes back every 20 minutes and on every start.

An update needs `latest.yml` (plus the installer and its `.blockmap`) in the release. `npm run release` and the workflow below upload all three. Releases that only contain the `.exe`, uploaded by hand, can't be found by the updater. Apps older than the first version with the updater (1.0.5) must be installed once more by hand; after that they update themselves.

The website shows the same **Update Now** banner when a newer website version has been deployed (it compares the page's build id with `/version.json`). Clicking it reloads the page.

### Automated releases (GitHub Actions)
Nothing has to be done by hand: push to `main` and the new version reaches the website and the installed apps.

| Repository | Workflow | What it does |
| --- | --- | --- |
| `db-backup-system-bakcend` | `.github/workflows/deploy.yml` | `npm run check` → Render deploy (deploy hook) → waits until `/api/health` reports the new commit → asks the desktop repo to release |
| `db-backup-system-frontend` | `.github/workflows/deploy.yml` | `npm run build` → Render deploy → waits until `/version.json` shows the new commit → asks the desktop repo to release |
| `db-backup-system-desktop` | `.github/workflows/release.yml` | On a push here, a request from the two repos above, or *Run workflow*: picks the next version, commits it (`chore(release): vX.Y.Z`), builds the Windows installer from the current code of all three repos, uploads the installer, `latest.yml` and the blockmap to a draft, checks them, then publishes the release |

**Versions** (semantic, from the latest release): `feat!:` / `BREAKING CHANGE` / `[major]` → major, `feat:` / `[minor]` → minor, anything else → patch. *Run workflow* can force major / minor / patch. Versions are always unique, and a release whose exact code (desktop + backend + frontend commits) was already released is skipped. Runs queue one at a time. Add `[skip release]` (or `[skip deploy]` in the backend/frontend) to a commit message to skip those steps.

**One-time setup** (*Settings → Secrets and variables → Actions* in each repo):

| Repo | Name | Kind | Value |
| --- | --- | --- | --- |
| backend | `RENDER_DEPLOY_HOOK_URL` | secret | Render → backend service → Settings → *Deploy Hook*. Then set Render *Auto-Deploy* to **Off** (or leave this empty and keep Render's auto-deploy; the workflow then just waits for it). |
| backend | `BACKEND_URL` | variable | `https://db-backup-system-bakcend.onrender.com` |
| frontend | `RENDER_DEPLOY_HOOK_URL` | secret | Render → static site → Settings → *Deploy Hook* (same note on Auto-Deploy) |
| frontend | `FRONTEND_URL` | variable | `https://db-backup-system-frontend.onrender.com` |
| backend + frontend | `DESKTOP_RELEASE_TOKEN` | secret | Fine-grained token with **Contents: Read and write** on `db-backup-system-desktop` |
| desktop | `SOURCE_REPOS_TOKEN` | secret | Only if the backend/frontend repos are private: fine-grained token with **Contents: Read** on both |
| desktop | `DESKTOP_API_URL`, `DESKTOP_WEBSITE_URL` | variables | Optional; override `config/defaults.json` in the build |

The desktop workflow pushes the version commit to `main` with the built-in token. If `main` is protected, allow GitHub Actions to push to it.

### Publish a release by hand (fallback; powers the website's "Download desktop app" button)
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

To do it by hand instead, run `npm run dist`, then on GitHub go to *Releases → Draft a new release*, attach `release/DB-Backup-Restore-Setup.exe` (keep that exact file name) **plus `release/latest.yml` and `release/DB-Backup-Restore-Setup.exe.blockmap`** (without them installed apps cannot update themselves), and publish.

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
