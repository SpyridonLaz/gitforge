# Decisions

Never re-propose a rejected or superseded idea without new information.

## Open (ask the user; recommendation in brackets)
| Question | Options |
|---|---|
| Upgrade Electron 33 (npm audit reports high advisories)? | **[Yes, to the current stable, in its own change: re-check node-pty prebuilds]** · stay on 33 |

## Standing
| Date | Decision | Why |
|---|---|---|
| 2026-11-09 | Electron desktop app, vanilla JS, no framework or bundler | User chose desktop; keeps the app small and the CSP strict (`script-src 'self'`). |
| 2026-12-12 | Scope = full git manager: working tree & hunks, graph/branches/tags, stash (Shelf), remotes & clone, conflict resolution, accounts, console | User: "make it a full blown git manager", all four clusters. |
| 2026-12-12 | Layout mix picked from the 20-layout gallery: **04 projects overview is the first screen**; repo screen = left rail **toggle buttons** (Project files · Commit · Shelf) stacked in a dock; **03** branch tree in the Log; **01/06** diff viewer, side-by-side default; **09** triple-split merge; **10** bottom PowerShell console, **pinnable** | User's picks after reviewing the gallery artifact. |
| 2026-12-12 | Square, dense enterprise-SaaS style: radius 0, neutral greys, one blue accent, dark default + light theme | User asked for "squared elements like an SaaS application … enterprise software". |
| 2026-12-12 | Every destructive action goes through one confirm dialog that names what is affected and whether it can be undone | User: "Confirm dialog each time". |
| 2026-12-12 | Console = real PTY (node-pty/ConPTY + xterm.js) with a `claude` button; app views refresh after console activity | User will run Claude Code inside PowerShell to do git operations. |
| 2026-12-12 | Accounts store no secrets: HTTPS via Git Credential Manager, SSH via key path; "Use here" writes local `user.*`, `credential.<host>.username`, `core.sshCommand` | Multi-provider accounts (GitHub/GitLab/…) without handling passwords or tokens. |
| 2026-12-12 | Conflict chunk counts as decided only when both sides are applied or ignored (JetBrains semantics); Apply with undecided chunks asks first | Matches the JetBrains resolver the user asked for. |
| 2026-12-12 | Renderer uses classic scripts on `window.App` instead of ES modules | ES modules over `file://` are blocked by Chromium's CORS rules. |

| 2026-12-13 | App Suite Launcher id `gitforge` (never changes); package = `dist/win-unpacked` zipped, exe `GitForge.exe` | Launcher contract §3; the id is the install folder. |
| 2026-12-13 | One version source: `package.json` `version`; CI refuses a tag that doesn't match it | Launcher contract; avoids releases whose zip name and app version disagree. |
| 2026-12-13 | User data stays in `app.getPath('userData')` (`%APPDATA%gentic-git-manager`); nothing is written beside the exe | Launcher installs each version in a new folder and deletes the old one. |
| 2026-12-13 | GitHub repo `SpyridonLaz/gitforge`, public; `main` is the release branch | User's choice. |
| 2026-12-13 | Renamed GitGoing → GitForge before the first catalog entry, so the launcher id changed once to `gitforge` | User's choice; nothing was installed under the old id yet. |
| 2026-12-14 | Theme colours = indigo layer from the user's editor export; backgrounds, console and terminal stay Crisp. Lower contrast accepted: input outline ~1.8:1, faint text 3.35/3.68:1, light on-danger 3.53:1 | User's choice; they prefer these colours over Crisp's contrast fixes. |

## Superseded
| Date | Was | Replaced by |
|---|---|---|
| 2026-12-12 | v0.1 single `renderer.js` with Commit/Log tabs and a project sidebar | Projects overview + repository screen (see Standing). |
