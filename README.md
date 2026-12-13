# GitForge

A desktop git manager (Electron) for every project under the `Projects/` workspace, laid out like the IntelliJ / JetBrains git tool. In each project, code and `.agentic/` changes are shown side by side. A built-in PowerShell console is meant for running Claude Code (or plain git) next to the GUI.

## Screens
**Projects overview (first screen)**
- KPI filters: all, with changes, unpushed, behind, conflicts.
- One card per folder, showing branch, sync state, conflicts, stashes, remotes and last commit.
- Repositories nested inside a folder (for example `rider-garage/api`, `rider-garage/app`) get their own card, `rider-garage / api`, so each one is committed and pushed on its own. A parent repo never stages an inner repo.
- Card actions: Open / Resolve, Fetch, Pull, Push, open a console in that project.
- Folders without git get Initialize git; folders without `.agentic/` get Kickoff `.agentic`.
- Toolbar: Fetch all, Clone (into the workspace, optionally with an account), Accounts.

**Repository screen**
- **Left rail with tool-window toggles.** Shown windows stack in the left dock, which is resizable.
  - **Project files**: the file tree with change markers.
  - **Commit**, with two tabs:
    - **Stage**: conflicts / staged / changes, split into code and `.agentic`. The commit box commits **one side at a time** (Code | .agentic): the other side's staged changes stay staged and get their own commit and message. Amend, sign-off and Commit-and-Push.
    - **Shelve**: stashes. Shelve the selection or everything (incl. untracked); unshelve (apply or pop), into a new branch, or delete.
  - Right-click a changed file (Commit list or Project files): Show differences, Add to .gitignore (tracked files are untracked, kept on disk), Rollback changes.
- **Editor tabs**
  - **Log**: branch tree (local tree / remotes / tags), colored commit graph, commit details.
  - **Diff tabs**: unified or side-by-side, with per-hunk Stage / Unstage / Discard.
  - **File tabs**: with blame.
  - **Merge**: the 3-pane resolver.
- **Merge resolver**: Ours | Result | Theirs.
  - Changed lines are highlighted, and ribbons link each chunk to its place in the middle.
  - Per chunk: `>>` / `<<` to apply, ✕ to ignore, double-click to edit.
  - Apply non-conflicting, Accept left / right, F7 to navigate, then Apply → Continue / Abort in the banner.
- **Branch / commit actions**:
  - branches: checkout, new branch, rename, delete (and delete on the remote), merge (--no-ff / squash), rebase
  - commits: Compare with HEAD (any branch, opens a file list with diffs), cherry-pick, revert, reset (soft / mixed / hard)
  - tags: create, delete, push
- **Remotes & Accounts**
  - Any number of remotes per repository (add, rename, edit URLs, remove, fetch).
  - Accounts for GitHub, GitLab, Bitbucket, Azure DevOps or a self-hosted host.
  - "Use here" sets the repository's commit name and email, credential username and SSH key.
- **Tray**
  - Closing the window asks whether to keep GitForge in the system tray (with "Remember my choice"), so it opens instantly next time. Consoles keep running while it's hidden.
  - Tray icon: click to open; right-click for Open, "When closing the window: Ask me / Stay in tray / Quit", and Quit.
  - Only one GitForge runs at a time: starting it again brings back the existing window.
- **Console** (bottom, `Ctrl+``)
  - A real terminal (PowerShell, Command Prompt or Git Bash) opened in the current project.
  - **Pin** keeps it open on every screen; unpinned, it hides when you click elsewhere.
  - The **claude** button starts Claude Code in it.
  - Git work done there (by you or Claude) refreshes the app's views automatically.

Every destructive action (discard, hard reset, force push, delete branch / tag / stash, clean, abort) asks for confirmation first. The dialog says what is affected and whether it can be undone.

## Run
```powershell
npm install
npm start
```
The workspace defaults to this app's parent folder (`Projects/`). Override with `AGM_WORKSPACE`.

### Portable .exe
```powershell
npm run dist
```
This builds `dist\GitForge-<version>-portable.exe`: one file, nothing to install. It needs Git on PATH. It isn't code-signed, so SmartScreen warns on first run (More info → Run anyway).

How the packaged app picks its workspace:
1. `AGM_WORKSPACE`
2. the folder saved from an earlier run (`%APPDATA%\agentic-git-manager\settings.json`; the dev build and the exe share this folder, accounts included)
3. the first folder with `.agentic\AGENT.md`, searching from the folder that holds the exe upwards
4. `Documents\Projects`, if it has `.agentic\AGENT.md`
5. otherwise it asks once, with a folder picker

A drive root, your home folder, or any folder above home is never used as the workspace (steps 2 to 5), because the app may only touch repositories inside it. The picker also asks before it uses a folder without `.agentic\AGENT.md`.

To switch workspaces, delete `settings.json` or set `AGM_WORKSPACE`.

Dev helpers:
- `node scripts/make-fixture.js <emptyDir>` builds sample repos (branches, tags, stashes, a bare remote, a merge stopped on a conflict).
- `npx electron scripts/shot.js <outDir> <steps.json>` drives the UI and saves screenshots.

### Release (App Suite Launcher)
Bump `version` in `package.json`, commit, then push a matching tag:
```powershell
git tag v0.1.0
git push --follow-tags
```
The `Launcher release` workflow builds `dist\win-unpacked` (`npm run dist:launcher`), zips it with `scripts\launcher-package.ps1` and publishes `gitforge-<version>-win-x64.zip` + `SHA256SUMS.txt`. It fails if the tag and `package.json` disagree. The catalog entry is in `launcher-entry.json`.

## Layout
- `src/main.js`: Electron main process. Validated IPC, and every repo path is checked to be inside the workspace.
- `src/preload.js`: the `window.agm` bridge (channel allowlist, terminal I/O).
- `src/git.js`: git operations via `execFile` with argument arrays. Never a shell string.
- `src/git-parse.js`: pure parsers (status, graph log, refs, stash, remotes, diff / hunks, blame).
- `src/graph.js`: lane layout for the commit graph.
- `src/merge3.js`: 3-way merge chunking (Myers diff, git-style hunk grouping).
- `src/accounts.js`: account profiles (no secrets) and provider-aware remote URLs.
- `src/console.js`: terminals via node-pty (ConPTY).
- `src/kickoff.js`: `.agentic/` scaffolding from the workspace templates.
- `src/renderer/`: the UI. Classic scripts on a shared `window.App` namespace: `core`, `diffview`, `console`, `home`, `changes`, `tree`, `shelf`, `log`, `merge`, `settings`, `repo`, `app`.

## Safety
- The renderer has no Node access; it only reaches the allow-listed `window.agm` API.
- Refs, names, remote URLs, config keys and stash refs are validated. Paths are resolved and rejected if they escape the repo or workspace.
- No passwords or tokens are stored. HTTPS sign-in goes through Git Credential Manager; SSH uses your key file.
- The console runs only what you (or the program you start in it) type. Nothing in the app writes commands into it except the explicit **claude** button.
