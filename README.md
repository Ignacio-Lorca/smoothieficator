# Smoothieficator

A free and open lyrics and chords teleprompter web application. Load songs from chord/lyric sources or enter them manually, then display them in a teleprompter-style view for live performances.

## Requirements

- Any modern web browser (Chrome, Firefox, Edge, Safari, etc.)
- **Static-only use**: any simple web host (or open `index.html` locally)
- **Hosted library**: PHP-capable hosting (e.g. cPanel) for the shared song library and the public now-playing overlay

## Features

- **Streamlined Interface**: Clean, compact design with a unified top bar for all controls
- **Multiple Song Import Methods**:
  - Copy-paste from any chord/lyric site or document
  - Manual song entry
- **Song Management**:
  - Saves songs to browser cache and (when configured) a shared server library
  - Easy browsing through your saved song library
  - Delete unwanted songs with a single click
- **Import/Export**:
  - Export all your saved songs as a JSON file for backup or transfer
  - Import a previously exported JSON file, or a wrapped `data/songs.json` library (`{ songs, updatedAt }`)
- **Auto-scrolling Teleprompter**:
  - Adjustable speeds with per-song speed memory
  - Precise chord positioning and formatting
  - Section highlighting (verse, chorus, bridge, etc.)
- **Advanced Display Controls**:
  - Zoom functionality (50%-200%) with per-song zoom memory
  - Fullscreen mode for distraction-free viewing during performances
  - Mid-width font scaling for laptop / tablet landscape viewports
- **Tools menu** (hamburger): Add Song, Import/Export, **Show Chords**
- **Show Chords**: Optional guitar fingering diagrams next to chord names (desktop); on narrow screens (≤768px) diagrams are forced off for density
- **SONG END**: Visible end marker; scroll stops with it in view; click advances to the next song (no auto-advance)
- **In-Song Editing**: Edit song content directly in the teleprompter view
- **Fullscreen Song Browser**: Navigate your entire song library in a dedicated fullscreen view. Search filters the list; the chosen sort order is also used by previous/next song
- **Responsive Design**: Works on multiple devices/screen sizes with touch-optimized mobile interface
- **Shared library (hosted)**: Songs stored via `api/songs.php` as JSON on the server. Saves are per song and written atomically
- **Offline fallback**: If the server is unreachable, the app uses the browser's local cache

## How to Use

1. Open the **Tools** menu (☰) for Add Song, Import/Export, and Show Chords.
2. Extract songs using one of the following methods:
   - **Copy-Paste**: Use a print-friendly view or plain text from any chord/lyric source for best results
   - **Manual Entry**: Enter song title, artist, and paste or type lyrics with chords
3. Adjust scroll speed and zoom level using the controls in the top bar (settings are remembered per song)
4. Use playback controls to start/stop scrolling or reset to the top
5. Navigate between saved songs using the navigation buttons, keyboard arrows, or click **SONG END →**. Next/previous follow the current search filter and sort
6. Use visual edit mode (**E**) to modify songs in the teleprompter (chords/sections look like performance view; paste auto-formats like Add Song; **Ctrl+Enter** saves)
7. Access your full song library with the fullscreen song browser (S key)

## Keyboard Shortcuts

- **Space**: Start/Stop scrolling
- **↑/↓**: Manually scroll up/down
- **Home**: Reset scroll to top
- **F**: Toggle fullscreen mode
- **E**: Toggle visual in-song edit mode
- **Ctrl+Enter**: Save changes (when in edit mode)
- **Esc**: Exit fullscreen, close dropdowns, or cancel edits (when in edit mode)

**Editing notes:** Copy-paste **Add Song** still auto-tags chords. In visual edit mode, pasting plain text runs the same chord formatter. Manual Add can leave the body blank to create a song and open the visual editor.
- **←/→**: Navigate to previous/next saved song
- **+/-**: Increase/decrease scroll speed by one step
- **Q/W**: Decrease/increase zoom level
- **A**: Open add song dropdown
- **S**: Open fullscreen saved songs browser
- **I**: Open import/export dropdown
- **K**: Show keyboard shortcuts

## Installation

### Static-only (no backend)

1. Clone this repository
2. Host the files on any static web server, or open locally
3. Songs are stored only in the browser (`localStorage`)
4. Public demo: https://anttiak.github.io/smoothieficator/

### Hosted library (PHP + JSON)

1. Deploy the repo to your web root (static files + `api/` + `data/`)
2. Ensure `data/` is writable by PHP (typical permissions: directory `755` or `775`, files `644` or `664` depending on host)
3. `api/songs.php` creates/uses `data/songs.json`. Writes go to a temp file, keep `songs.json.bak`, then replace the live file
4. By default the app calls the `api/` folder next to the page, so a copy in `/Test/` uses `/Test/api/`. Override before scripts load only if the API lives somewhere else:

```html
<script>
  window.SMOOTHIEFICATOR_STORAGE_ENDPOINT = "https://your-domain.example/api/songs.php";
  window.SMOOTHIEFICATOR_NOW_PLAYING_WRITE_ENDPOINT = "https://your-domain.example/api/now-playing-write.php";
</script>
```
If the library API only accepts POST, song save/rename/delete falls back to a full-library POST.

5. `data/songs.json` is not tracked in git; the live library lives on the server. Protect `api/` with your host's access controls (e.g. HTTP auth, IP allowlist).
6. Library API:
   - `GET api/songs.php` — full library (`{ songs, updatedAt }`)
   - `PUT api/songs.php` — `{ id, song }` upsert one song
   - `DELETE api/songs.php` — `{ id }` remove one song
   - `POST api/songs.php` — `{ songs }` bulk replace (import)
   - If `songs.json` is unreadable, GET serves `songs.json.bak` when valid; otherwise HTTP 500 (never an empty library)

## Shared library across devices

1. Open the **same hosted URL** on every device (phone, tablet, laptop).
2. Use one shared song library: add songs on one device or import JSON once so all clients load from the server.
3. Each song has a stable `syncId`.
4. **Status row** (top bar): **Songs** — library sync (`Synced` / offline cache / errors)

## OBS now-playing overlay

Use [overlay.html](overlay.html) as an OBS **Browser Source** to show the current song as a horizontal scrolling `Title by Artist` ticker.

The overlay is safe to leave **public**: it only calls read-only [`api/now-playing.php`](api/now-playing.php), which returns `{ title, artist, updatedAt }` (no lyrics, no full library). The main app writes the current `songId` through password-protected [`api/now-playing-write.php`](api/now-playing-write.php) into `data/now-playing.json` when the displayed song changes.

1. Deploy the site (same folder as the teleprompter).
2. In OBS: **Sources → Browser** → URL `https://your-domain.example/overlay.html` (or `https://smoothieficator.nachosavage.com/overlay.html`).
3. Suggested size: width **1920**, height **80–120**.
4. Leave **Shutdown source when not visible** unchecked so polling keeps running when the scene is inactive.
5. Transparent background; polls `SMOOTHIEFICATOR_NOW_PLAYING_ENDPOINT` (default `/api/now-playing.php`).

### HostGator folder password + public overlay

Protect the site folder in cPanel as usual, then keep these exemptions (shipped in [`.htaccess`](.htaccess) and [`api/.htaccess`](api/.htaccess)). If Password Protect Directory rewrites `.htaccess`, paste them back:

**Site root `.htaccess`**

```apache
# Smoothieficator public exemptions (HostGator directory password)
<Files "overlay.html">
  Satisfy Any
  Allow from all
</Files>
<Files "favicon.ico">
  Satisfy Any
  Allow from all
</Files>
```

**`api/.htaccess`**

```apache
# Smoothieficator public exemptions
<Files "now-playing.php">
  Satisfy Any
  Allow from all
</Files>
```

Do **not** exempt `songs.php` or `now-playing-write.php`.

## Development smoke check

Chord normalize/lookup (including minor vs major shapes such as `Bm`):

```bash
node scripts/chord-lookup-smoke.js
```

## Privacy Note

Songs are always cached in your browser for faster loading. When remote endpoints are configured, song data is also stored on **your** server. Access to those APIs should be restricted on the server; this repository does not embed credentials.

## License

This project is licensed under the MIT License. See the LICENSE file for details.

## About

Created for and by musicians who need a simple, effective teleprompter for performances.
