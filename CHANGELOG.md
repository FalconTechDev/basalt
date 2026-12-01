# Changelog

All notable changes. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Changed
- Project licence is now AGPL-3.0 (own files); inherited code keeps its original terms until replaced.
- The runtime is built from a stock Electron 39.8.6 instead of a renamed copy of another app's runtime. The installer is 94 MB.
- The README, contributing guide and issue templates are rewritten in English.

### Added
- `vendor/` with third-party libraries, their licence texts and a manifest.
- `docs/REPLACING_INHERITED_CODE.md`: measured share of inherited code (about 3 % of `src/app.js`) and the replacement plan.
- `build-app.mjs` no longer needs git history once a function has been replaced.

## [0.3.11] — 2026-12-01

### Board: share by link

- **Share a board as a read-only web page.** A Share button is on the board toolbar and in the file menu. The board is served from this machine through an SSH tunnel (localhost.run); the link works on phones and desktops while Basalt is open.
- Files can be attached to a shared link: add them one by one in the link window (drag and drop or the button), guests see them listed on the page and can download each with resume.
- Viewer count and live statistics on the shared board; marks appear on the board itself, in the file list and in the status bar.
- The shared page draws the board properly: frames, folded branches, drawings, link fields; updates cannot stall; the freshest board tab is always used.
- Several boards can be shared by link at the same time.

### Board: layout panel

- **Layout panel** in three tabs (Arrange, Style, Connect). All changes are a draft — Apply or Cancel before anything is written to the board.
- Trees, mind maps, grids, circles and radial maps with even spacing; compact variants for every shape.
- One main card can be pinned: it stays in its position when the rest are arranged around it.
- Text-driven sizing: cards grow to fit their text after typing, pasting, importing, resizing (hold Alt to override) and aligning; a board offers to reveal what is hidden.
- Alignment is always measured from the original pre-draft view.
- **Fold a branch**: a tab on the card shows the count and colours inside; a stack appears under the folded card; a preview shows what goes away; folds one level at a time with a wave animation. Works on the shared page too.
- Frames can be folded on the board and on the shared page; selected cards can be rearranged inside a frame.

### Board: activity and version history

- **Activity log works like git.** Each entry records exactly what changed, shows it on hover and highlights it on the board, and can be individually reverted.
- Entries can be searched by person, action type and changed text.
- **Version history** is a two-pane window: a screenshot of each saved state on the left, a list of what restoring it would change on the right.

### Board: extensions (plugins)

- **Extensions can add cards to a board** — one block in free space, linked in a column layout, undone in a single step.
- Extensions can add buttons to the toolbar of any selected card; appended blocks can carry a picture and are scrolled into view whole.
- Extensions can add multiple entries to a card's context menu; their blocks can include named links.
- Installed extensions load at start-up. A ribbon button opens the extensions window; install from a ZIP file works from there too. Settings for each extension are stored in their own folder.
- Unsafe IDs and file names in a manifest are refused. The built-in OSINT panel is removed and published as a separate extension ([basalt-osint](https://github.com/FalconTechDev/basalt-osint)).
- API v3 and the CLI cover extensions and the routes they add (the OSINT extension's routes among them).

### Board: other

- **Comb arrows into trunks** that branch on the way. The frame fold button is separated from the delete cross so it can be clicked reliably.
- Ctrl+wheel zooms in small steps (one notch was 2.7×; now it is proportional).
- Cards folded away under a parent move with it.
- `basalt://` links no longer trigger Obsidian when it is installed on the same machine.
- Window minimize/maximize/close buttons no longer shrink on press; clicks near the edge of the close button were previously lost.

### Interface and settings

- **Own drop-down lists and colour picker** throughout the app.
- **Material knobs** (glass, matte, clean) picked by sample; all three redesigned. Panels, menus and dialogs use a single consistent shape.
- Quieter light theme; transparency level and material type in settings.

### Fixed

- **Board export** no longer captures dialogs, notices, menus, sidebars and scrollbars — only the board content.
- **"Copy path"** in the file menu now works as two entries: full disk path and vault-relative path.
- **Version mismatch** — the app reported 0.1.0 everywhere and kept prompting for updates on every launch. The installer now stamps the correct version.
- Start-up: Basalt's tabs register before the saved layout is restored; a board being restored no longer stalls the start. Fixes an open board turning into an empty tab and a start that never finished (no tabs, half the interface missing).
- Closing: the window disappears immediately and saving finishes in the background.
- Closed boards no longer error on late file-change events (closing other tabs, opening the trash); the daily notes settings page opens again.
- The activity pop-up closes on a click outside, Escape or its own close button.

### Changed

- The runtime is built from a stock **Electron 39.8.6** zip. Installer is 94 MB.
- Linux x64 (`.tar.gz`) and macOS arm64/x64 (`.zip`) builds are now produced by `build-unix.mjs` from stock Electron zips. macOS builds are unsigned; first launch: right-click → Open, or `xattr -cr Basalt.app`. See `docs/BUILD-UNIX.md`.

## [0.3.10]

### Fixed
- Ctrl+V on a board works wherever the focus is: a picture from the clipboard, a file copied in the file manager (a `.board` becomes cards, images and text files become cards) or plain text.
- Pictures pasted or dropped from outside are saved as files in the vault root (the "move images" feature can file them away); the card follows the file when it is moved or renamed.
- The README no longer lists the integrated terminal, which is not part of the app at the moment.

## [0.3.9]

### Added
- Linux x64 (`.tar.gz`) and macOS arm64 / x64 (`.zip`) builds from stock Electron 39.8.6, made by `build-unix.mjs` (see `docs/BUILD-UNIX.md`). The macOS builds are unsigned, untested on a Mac and have no terminal helper; the Linux build includes the terminal and command-line helpers.
- Dropping a board from the vault onto a board adds a board card: a picture drawn with the board's own link rules, refreshed when the file changes, opened with a double click, linked in the graph.
- Notes and `.txt` files dropped on a board become live file cards (edits go both ways).
- Dropping or pasting `.board`, `.canvas`, images and text files from the computer or from an opened folder's file manager works; Ctrl+V takes files from the clipboard.

### Fixed
- The launcher finds the app through `process.resourcesPath` (needed inside a macOS `.app`); the in-app updater no longer tries to run the Windows installer on other systems; without `basalt-pty` the terminal says so.
- Idle CPU: a graph tab swap loop and a share animation loop kept the window repainting.
- Boards written as plain JSON (no ydoc) open with their cards, and the board file now keeps link sides, shapes and card fields.
- Round toggle thumbs and click-outside closing in the graph panels; English strings in the interface.

## [0.3.7]

### Added
- Board: virtualised rendering for very large boards, frames with explicit membership, curved links by default, link ports, markdown cards with a formatting toolbar, export through window capture (all, selection or a drawn area; original, white, black or transparent), drawing lock, number keys for tools, shape snapping.
- Graph: redesigned 2D renderer with filters, legend, path finding, pins and export.
- CLI and local API: about 25 routes, documented in `docs/CLI.md`, `docs/API.md` and `docs/api/openapi.yaml`.
- Interface: calmer home screen, custom thin scrollbars and cursors, transparency level, type and on/off switch.
- A new start window.

### Fixed
- Closing the app flushes open boards and shared rooms before exit.
- Double click on card text no longer creates a new card.
- Ctrl+B, I, E and K work inside cards.
