# To do

## Waiting on the user
- [ ] Check the first launcher release (Actions → Launcher release for `v0.1.0`) and add `launcher-entry.json` to `app-suite-launcher/catalog/apps.json` (+ optional icon `src/assets/icon.png` → `catalog/icons/gitgoing.png`).
- [ ] Next release: bump `package.json` `version`, commit, `git tag v<version>`, `git push --follow-tags`.
- [ ] Answer the open questions in `decisions.md` → Open (Electron upgrade, put this project under git).
- [ ] Add your real accounts in Remotes & Accounts (GitHub / GitLab …) and try "Use here" on a repo.
- [ ] Try `claude` in the console on a real project.

## Next
- [ ] Open LOW risks in `risks.md`: R-18 rollback of a staged rename, R-19 sequencer errors reported as conflicts while conflicts exist, R-6 reads follow in-repo symlinks, R-14 terminals may leak on Ctrl+R reload, R-16 merge view with mixed line endings / delete-modify, R-27 any hidden share (`\\nas\team$`) is refused as a workspace (only drive shares should be), R-25 a saved workspace on an offline share stalls startup ~20 s.
- [ ] S-5: show the active workspace and where it came from, with a "Change workspace…" action (today: delete `%APPDATA%\agentic-git-manager\settings.json`).
- [ ] Interactive rebase (reorder / squash / reword) — not built yet.
- [ ] Two-pane mode toggle for the merge view (only 3-pane exists).
- [ ] Command palette (Ctrl+K) — planned in the layout gallery, not built.
- [ ] Re-check the console when Electron is upgraded (node-pty prebuilds must match the Electron ABI).
