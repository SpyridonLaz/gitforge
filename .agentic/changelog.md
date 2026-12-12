# Changelog

Newest first. One line per change.

## 2026-12-12
- Close-to-tray: closing asks Stay in tray / Quit / Cancel with "Remember my choice" (`closeBehavior` in settings.json; `src/tray.js`); tray menu changes the choice; single-instance lock; app/tray icons in `src/assets/`.
- Theme: Slate Blue (light + dark) from the theme explorer; new `--onac` token for text on accent fills (dark accent needs dark text); console colors matched.
- Renamed to GitGoing (window, header, productName, exe `GitGoing-<version>-portable.exe`). Package `name` stays `agentic-git-manager` so userData (accounts, settings) does not move.
- Commit box commits code or `.agentic` on its own (`commit({ only })`); the other side's staged index entries are saved and restored byte for byte. Merge/cherry-pick/revert commits stay whole.
- Commit tool window has Stage / Shelve tabs; the separate Shelf window is gone.
- Right-click: Add to .gitignore (+ untrack), Rollback changes, Show differences (Commit list and Project files). Log: Compare with HEAD tab.
- Inner repositories (e.g. `rider-garage/api`) are listed as their own projects; `isRepo` requires `--show-toplevel` = folder; staging/discard never touch a folder holding its own `.git`. Stale status from a repo you switched away from is ignored.
- Portable Windows build: `npm run dist` → `dist\AgenticGitManager-<version>-portable.exe` (electron-builder; node-pty N-API prebuilds unpacked from asar, no rebuild; signing step off). The packaged app finds its workspace via `src/workspace.js` (env → saved → walk up for `.agentic\AGENT.md` → `Documents\Projects` → folder picker).
- Full git manager. Projects overview as the home screen. Repository screen with Project files / Commit / Shelf toggles, a Log tab (branch tree + lane graph + details), unified/side-by-side diffs with hunk staging, and file blame.
- 3-pane merge resolver (Ours | Result | Theirs) with ribbons, `>>`/`<<`/✕ per chunk, hand edits, Apply → Continue / Abort.
- Branches, tags, cherry-pick, revert, reset, merge, rebase; stash as "Shelf"; clean; amend / sign-off.
- Remotes & Accounts: any number of remotes; GitHub / GitLab / Bitbucket / Azure / self-hosted accounts; provider-aware URL builder; clone into the workspace.
- Bottom console: PowerShell / cmd / Git Bash PTY, pinnable, `claude` button, follows the open repository, auto-refreshes views.
- Fix: a merge in progress was no longer listed as both staged and unstaged (`parseStatus` → `conflicted`).
- Fix: a background refresh no longer wipes merge decisions in progress.
- Fix: `run()` returned `undefined` for successful void calls, which skipped the refresh after "Apply and mark resolved".
- Dev: `scripts/make-fixture.js` (sample workspace), `scripts/shot.js` (scripted screenshots).

## 2026-11-09
- v0.1: IntelliJ-style commit/log tool window, code and `.agentic/` side by side, git init, `.agentic/` kickoff scaffolder.
