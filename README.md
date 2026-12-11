# Nexus

A Steam / Epic-style game launcher for **Scratch & TurboWarp** games. It runs as a **website**, a **Linux app** (AppImage / .deb) and a **Windows app** (.exe), all from the same code.

- **Store:** a rotating featured banner, game cards, and update news
- **Game pages:** a trailer (video file or YouTube), screenshots, description, controls, patch notes
- **Library:** a Steam-style list with a hero banner, a big Play / Install / Update button, version, last played, play time and size
- **Install system:** games download with a progress bar and a queue, and are checked against a SHA-256 checksum. After that they play **offline**.
  - In the desktop app, games are saved as real files on disk (`~/.config/Nexus/games` on Linux, `%APPDATA%/Nexus/games` on Windows)
  - In the browser, games are saved in IndexedDB
- **Update system:** the launcher compares installed versions with the catalog. It shows "Update available", can update in the background, and lets you update everything at once.
- **Launcher self-update:** the AppImage and Windows app update themselves from GitHub Releases
- **Player:** games run on TurboWarp's runtime (compiler, 60 FPS, interpolation, high-quality pen), with green flag, stop, fullscreen and exit
- Also included: verify files, uninstall, favorites, search, settings, and play time tracking

## Run it locally

```bash
npm install
```

```bash
npm run web
```
Then open http://localhost:8080 for the website version.

```bash
npm start
```
This opens the desktop app.

## Clips, Studio and Community

- **While playing:** press **F8** to save the last 30 seconds (instant replay; the length is in Settings), or **F9** to start and stop a recording. The scissors and record buttons in the game bar do the same. Clips include the game's sound.
- **Video format:** downloads and shared clips are encoded once, from the original recording, as **MP4 (H.264 + AAC)** by default, which plays everywhere. Settings also offer MP4 with AV1 (smallest files) and WebM. Encoding uses the device's video encoder (hardware where available) and a constant-quality mode, so simple scenes come out tiny and busy scenes keep their detail. In testing, 31 seconds of busy gameplay went from 4.4 MB to 1.9 MB as H.264 or 0.7 MB as AV1, with no visible loss.
- **Studio** (sidebar): every clip is saved on your device. Open one to trim it (drag the yellow handles, or press I and O), rename it, pick a thumbnail, download it as a video, or share it. You can also import a WebM or MP4 file.
- **Community** (sidebar): shared clips and discussion posts, newest or most liked, from everyone or just friends, and filtered by game. Each game has a community hub. Signed-in players can like, comment and post. Shared clips can be up to 80 MB and 5 minutes long, and can be public or unlisted (link only).

## Add your own game

1. In TurboWarp or Scratch, use **File → Save to your computer** to get a `.sb3` file.
2. Run:

```bash
npm run add-game -- "C:/path/to/My Game.sb3" "My Game"
```

This creates `app/games/my-game/` with:

```
game.json      ← title, description, tags, controls, version, patch notes, settings
game.sb3       ← your project
media/         ← placeholder art; swap in your own
```

3. Edit `game.json`, then add your art to `media/`:

| File | Size | Used for |
|---|---|---|
| `hero.jpg` | 1920×620 | Library banner and store carousel |
| `capsule.jpg` | 600×800 | Store cards |
| `logo.png` | transparent | Drawn over the banner |
| `icon.png` | 256×256 | Sidebar and lists |
| `shot-*.png` | any | Screenshots |
| `trailer` | `.webm`/`.mp4`, or a YouTube link | Trailer |

The game can also come from somewhere else:
- **A TurboWarp Packager HTML export:** `npm run add-game -- game.html "My Game"`
- **A shared project on scratch.mit.edu:** `npm run add-game -- scratch:123456789 "My Game"`. The launcher downloads the project and all its assets when you install it, so it still works offline.

### Godot games (website only)

1. In Godot, add a **Web** export preset (**Project → Export → Add → Web**). Turn **Thread Support** off; that's the default since Godot 4.3, and Godot 3 games are fine as they are. Export to an empty folder.
2. Run:

```bash
npm run add-game -- "C:/path/to/export-folder" "My Game"
```

The tool copies the export into `app/games/my-game/build/`. It gzips the large files; the engine goes from about 35 MB to 8 MB. Anything still over Cloudflare's 25 MB file limit is split into parts. When someone clicks Install, the launcher downloads the files, checks each one, and keeps them in the browser so the game runs offline. Clips (F8), recording (F9) and the game's sound all work.

To ship an update, export again and run `npm run release -- my-game 1.1.0 "Title" "note" --file "C:/path/to/export-folder"`.

- **Exports with threads** (Thread Support on, or any Godot 4.0–4.2 export) need cross-origin isolation, so they open in their own browser tab. Clips and recording don't work there, and Safari can't run them.
- **Desktop app:** Godot games show **Play on the website** and open in the player's browser.

To control how a game runs, set these in `game.json`: `"options": { "fps": 60, "turbo": false, "interpolation": true, "highQualityPen": true }` and `"stage": { "width": 480, "height": 360 }`.

## Ship an update for a game

```bash
npm run release -- my-game 1.1.0 "Boss fight update" "Added a boss" "Fixed jumping" --file "C:/path/to/My Game.sb3"
```

Commit and push. Every launcher that has the game installed sees **Update available**, or updates by itself if auto-update is on.

## Publishing

### Website (GitHub Pages)
1. In the repo, go to **Settings → Pages → Source** and pick **GitHub Actions**.
2. Push to `main`. `.github/workflows/pages.yml` deploys the `app/` folder to `https://teshunxd.github.io/nexus/`.

The desktop app loads its game list from this URL (`remoteBases` in `app/config.json`). That means new games and updates reach `.exe` users without a new installer. Without internet, it falls back to the games bundled inside it.

### Accounts and friends (Cloudflare Pages + D1)
Sign-in, friends, online status and synced play time run on Cloudflare (free plan). GitHub Pages can only host files, so the website works there without accounts.

1. In the Cloudflare dashboard go to **Workers & Pages → Create → Pages → Connect to Git** and pick `TeshunXD/nexus`.
   - Framework preset: **None**
   - Build command: leave empty
   - Build output directory: `app`
2. Go to **Storage & Databases → D1 → Create database** and name it `nexus`.
3. Open the Pages project, then **Settings → Bindings**:
   - **Add → D1 database**: variable name `DB`, database `nexus` (accounts, friends, posts, comments).
   - **Add → R2 bucket**: variable name `CLIPS`, bucket `nexus-clips` (shared video clips).

   Save, then **Deployments → Retry deployment** on the latest one.
4. Open `https://<your-project>.pages.dev/api/health`. It should say `"ok":true`.
5. For the desktop app, add your site (e.g. `https://nexus5.dpdns.org/`) to `remoteBases` in `app/config.json` (or set `apiBase` to `https://<your-project>.pages.dev/api/`).

**If Cloudflare made a Worker instead (a `workers.dev` address):** that works too. `wrangler.jsonc` and `worker.js` serve `app/` and run the same API, and the `DB` and `CLIPS` bindings come from `wrangler.jsonc`, so you don't add them by hand. Use deploy command `npx wrangler deploy`, leave the build command empty, and keep the Worker named `nexus`. A Pages project ignores both files.

The tables are created automatically on the first request. Without the `CLIPS` bucket everything else works, but sharing clips shows a "not set up" message. The server code is `functions/api/[[path]].js`. Passwords are stored as salted PBKDF2 hashes, and 8 wrong passwords lock an account for 10 minutes.

To try it locally (needs `npx wrangler`):

```bash
npx wrangler pages dev app --d1 DB=nexus-local --r2 CLIPS=nexus-clips
```

### Desktop apps (Linux + Windows)
1. Bump `"version"` in `package.json` and push to `main`.
2. On GitHub, go to **Releases → Draft a new release**, create the tag `v` + that version (for example `v1.0.1`, lowercase `v`, no dot after it), and publish.

`.github/workflows/release.yml` builds `Nexus-x.y.z-x86_64.AppImage`, `Nexus-x.y.z-amd64.deb` and `Nexus-Setup-x.y.z.exe`, and attaches them to a GitHub Release. Installed AppImage and Windows copies update themselves. For that to work, the repo must be **public**.

To build yourself:

```bash
npm run dist:linux
```

```bash
npm run dist:win
```

Run `dist:win` on Windows.

### Installing on Debian / Ubuntu

The `.deb` is the easiest option:

```bash
sudo apt install ./Nexus-1.0.0-amd64.deb
```

Then open **Nexus** from your app menu, or run `nexus`.

The AppImage needs no install, but it needs FUSE 2:

```bash
sudo apt install libfuse2
```

```bash
chmod +x Nexus-1.0.0-x86_64.AppImage
```

```bash
./Nexus-1.0.0-x86_64.AppImage
```

## Project layout

```
app/                 the launcher UI (static site, no build step)
  index.html, styles.css, js/   UI, catalog, installer, storage, player
  player.html        runs Scratch projects (TurboWarp scaffolding)
  games/index.json   which games exist + which are featured
  games/<id>/        one folder per game
functions/api/       accounts, friends and community API (Cloudflare Pages Functions + D1 + R2)
desktop/             Electron shell (main.js, preload.js)
tools/               add-game, release, catalog check, local server
tools/demos/         generators for the 3 demo games, art and trailers
.github/workflows/   website deploy + Windows build
```

Scratch projects run on [TurboWarp scaffolding](https://github.com/TurboWarp/scaffolding), and clips are converted with [Mediabunny](https://github.com/Vanilagy/mediabunny) and its AAC encoder. Both are MPL-2.0 licensed.
