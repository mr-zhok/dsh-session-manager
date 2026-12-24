# dsh-session-manager — session and workspace manager for DeepSeek Harness

English | [中文](README.zh.md)

![version](https://img.shields.io/badge/version-0.12.6-blue) ![DeepSeek Harness](https://img.shields.io/badge/DeepSeek%20Harness-0.4.0--alpha.1-1082ff)

> **This repository is a privately maintained fork of `hkkz9522/dsh-session-manager`** (`github.com/mr-zhok/dsh-session-manager`, independently evolved since 0.8.0). The package is `@zhang/dsh-session-manager`, distributed as the self-built `zhang-dsh-session-manager-0.12.6.tgz`; it is **not published to npm and does not follow the upstream update feed**. The npm / third-party-market commands in Section 3 refer to the upstream official package `dsh-session-manager`, not to this fork; see 3.4 for fork installation.

## 0 Overview

DeepSeek Harness session and workspace manager —— Workspaces: archive and visibility. Sessions: move, migrate presets, delete, favorite, review later, prioritize, tag, and annotate. Batch operations.

The Web UI and Desktop app share the same plugin Host/client functionality; environment-specific installation notes are documented below. This fork carries independent hardening for deletion cascades, projection-cache cleanup and archive visibility (see 1.1, 1.5 and `CHANGELOG.md`).

## 1 Features

### 1.1 Session lifecycle management

- **Delete** is irreversible and always asks for confirmation. Deleting a parent session also deletes its descendant subagent sessions. Deletion first requires a preview that returns a one-time `previewToken` (`randomBytes(32)`, bound to the peer, route and target session ID list, valid for 2 minutes, invalidated on use). Delete/batch-delete requests without a token return 409 and delete nothing. If new descendants appear after the preview, deletion is refused because the confirmed scope changed.
- Deletion cancels Agent work and waits for idle completion and pending session writes, while the host owns Agent scope teardown. A failure or timeout stops further deletion and reports any partial completion. After deletion the plugin emits `session-manager/session-deleted` to third-party plugins (3-second cap; failures are warnings only).
- **Projection cache cleanup**: session deletion also removes its checkpoint and retained legacy cache entry, including cascaded subagents and batch deletion. Delayed writes from the deleted lifecycle are blocked. Cleanup failures are reported as warnings; they do not undo session deletion. The configured DSH home may be a junction or symbolic link; links inside cache paths remain restricted.
- **Archive / Unarchive** moves a session in and out of the active list while retaining its conversation history. Associated Git worktrees may be cleaned up according to DSH's settings. Since 0.12.6 an archived session is genuinely hidden from the DSH sidebar instead of staying there greyed out.
- **Move to workspace** keeps history, title, archive state and derived-session relationships intact, rewrites the session's `cwd` to the target workspace, synchronizes the runtime `workingDirectory` projection for active agents, and updates the live writer's header in place so any pending tool calls keep landing on the new path. When the session's `cwd` already equals the target workspace path but its membership was never recorded, only the missing membership is repaired: no `cwd` rewrite, no artifact rewrite or move, and no session restart.
- **Migrate Agent preset** rewrites the latest `agent-preset/selected` event (or the session header if no such event exists) so a session whose preset was renamed or removed can resume. Message history is never altered.
- The preset dialog opens with its choices ready. The action button indicates preparation; click it again to cancel. Preparation failures appear in the panel and can be retried.
- Presets can be switched only while the session is idle. Stop the task or wait for the current turn to finish before switching; no change is queued for a later turn.
- **Git Worktree**: cross-workspace moves are refused when a session has a recorded Worktree association or uses a Git indirection directory. Archiving follows DSH's Worktree cleanup settings. Deleting a session does not remove project directories, Git worktrees, or branches.

### 1.2 Session shortcuts

- **Favorites / Review-later** are manual flags that survive archive and session end; neither is cleared automatically.
- **Search** matches title, session ID, note and tags case-insensitively, trims whitespace, and never reads chat history.
- **Filters and sorting** combine a workspace selector (All / Ungrouped / specific) with an archive filter (All / Active / Archived), then layer favorites / review, tag and priority filters on top. Sort by recently updated (default), least recently updated, newest created, oldest created, name ascending (A-Z), name descending (Z-A), or **priority (1 → 5)**.
- **Priority** is a dropdown **1 Highest, 2 High, 3 Normal, 4 Low, 5 Lowest**, default **3 (Normal)**; legacy `null` priorities are normalized to 3.
- **Tags / Notes**: up to 20 tags per session (≤ 32 characters each) and a 2000-character note. Both English `,` and Chinese `，` are separators, whitespace is trimmed, duplicate tags are merged case-insensitively.
- **AI-assisted tagging** is manual and opt-in: **Copy Prompt** writes a structured prompt (Chinese or English, matched to the active UI) to the clipboard; **Import** parses the clipboard JSON (tolerating Markdown fences, conversational wrappers, smart quotes, stray backslashes and a leading BOM), validates it against the same limits, and populates the editor fields. Neither button calls a model automatically.
- Annotations live in plain text under the DSH home (`dsh-session-manager/annotations.v1.json`), keyed by session ID. Same-origin client instances stay in sync via `BroadcastChannel`. Saves are durable across crashes; revision conflicts surface a "load latest" prompt.

### 1.3 Bulk management

- **Batch process mode**: click the toggle in the panel header to reveal row checkboxes, a **Select all in filter / Clear selection** toolbar pair, and the bulk action bar. Exiting batch process clears the current selection.
- **Action bar** lists every batch action:
  - **Annotation toggles**: **Archive / Unarchive / Favorite / Unfavorite / Mark for review / Clear review flag**.
  - **Mutating actions**: **Add tags / Clear tags / Set priority / Move to workspace / Migrate preset / Delete session**.
- **Confirmation flow**:
  - Non-destructive actions (archive / unarchive / favorite / unfavorite / review / unreview / add-tags / clear-tags / set-priority / move / preset-migrate) fire immediately and report per-session results in a **result dialog** with **Success / Failed / Skipped** groups and a one-click **Retry failed** that re-arms the failed IDs into the selection.
  - Destructive actions (**delete session**) first open a **preview dialog** listing the targeted sessions, then show a progress bar, then a per-id result dialog.

### 1.4 Plugin updates and settings

- **Self-update check**: The entry point lives in the Settings Card (the panel header no longer carries an npm icon button, since this fork does not track the upstream update feed). One-click updates use DSH's native update operation when available, with a fallback for older hosts. Install-source protection, registry selection, persistent status, post-install checks, and restart/refresh prompts remain available; failures report rollback or manual recovery status.
- **Settings Card**: Registered under DSH Settings (`settings.plugin.item`). Displays current version, latest version, inline check/update buttons, an auto-check toggle, and GitHub repository link.
- **Install Source (Registry)**: Select between **npm official registry** (`registry.npmjs.org`, default) and **China mainland mirror** (`registry.npmmirror.com`) in the Settings Card. Check for updates and download packages directly from the selected registry.
- **Dialog opacity**: A 50%–100% slider (5% steps, default 100%) with a "Reset to default" button in the Settings Card's preferences section. Adjusts the background fill opacity of plugin dialogs in real time while keeping text, buttons, inputs, tags, and borders fully opaque.
- **Theme**: Automatically follows the active DSH theme (including third-party theme plugins). Dialogs, settings cards, title-bar buttons, menus, inputs, and all other UI elements seamlessly adapt to light and dark themes.
- **Unified dropdown styling**: All select dropdowns (sort, filter, priority) use rounded, shadow-free menus matching the active theme. Menus match the trigger width within the visible viewport, choose an opening direction based on available space, and close when zoom, panning, or the soft keyboard changes that viewport.

### 1.5 Workspace Archiving and Management

- **Two-page tab switching**: Seamlessly switch between "Session Management" and "Workspace Management" in the dialog header, preserving each page's distinct search, filter, and sort states.
- **Workspace list**: Displays all registered workspaces with title/name, physical path, session count, latest activity timestamp computed from member sessions, and right-side toggle switch.
- **Search, filter, and sort**: Case-insensitive search across name and path; filter by All / Active / Archived; sort by Recently Updated, Earliest Updated, Name A-Z, or Name Z-A; counter display and adaptive toolbar wrapping.
- **Toggle switch and archiving**:
  - **Turn OFF (Archive)**: Pre-checks session activity (rejects safely if any session is running), cascades archiving to all unarchived member sessions, hides workspace from DSH native sidebar, and automatically rolls back if partial failure occurs.
  - **Turn ON (Restore)**: Removes archive mark, restores workspace in native sidebar, unarchives member sessions previously archived by the workspace operation while keeping individually archived sessions intact. Creating an identical-path workspace restores visibility automatically.
- **Native sidebar hiding without ungrouped spill**: Employs derived snapshot interception with session ID unioning into `archivedSessionIds` so hidden workspace sessions never spill into "Ungrouped", supporting dark/light themes and persistent recovery across DSH restarts.
- **Archived sessions hidden from the sidebar (0.12.4–0.12.6, adapted to DSH 0.4)**: the derived `sessions.list` view removes archived sessions from both `ids` and `byId`, because DSH sidebar groups resolve `workspace.sessionIds` through `list.byId` rather than reading only `ids`; archiving/unarchiving recomputes immediately on DSH workspace notifications. The plugin's own management panel keeps reading the unfiltered raw snapshot, so its "Archived" filter still lists these sessions for inspection and unarchiving while the sidebar hides them.

## 2 UI entry points

### 2.1 Title bar

The right side of the title area exposes actions for the **current session**: **Archive / Unarchive**, **Favorites**, **Review-later**, **Tags / Notes**, **Move to workspace**, **Switch preset**, **Delete session**, and **More actions** (`⋯`), matching the management panel's action order. On narrow screens, More presents the same actions in a floating menu outside the title bar.

### 2.2 Sessions and workspaces management entry and interface

Open **Sessions & Workspaces** from the bottom of DSH's sidebar to browse all sessions and workspaces. Click a session title to open it; there is no separate Open button. Row actions, including **Migrate preset**, use icons with hover descriptions and accessible labels. The session tab supports switching workspaces, searching by title / ID / notes / tags, filtering, and sorting; the workspace tab supports searching, sorting, bulk actions, and visibility toggling.

### 2.3 Bulk management

The **Batch process** button in the session manager panel header is the entry point: click it once to enter batch process (row checkboxes appear, the **Select all in filter / Clear selection** pair and the bulk action bar show up); click it again to exit batch process.

### 2.4 Settings Card

Navigate to DSH Settings -> Plugins -> Session Manager to inspect versions, switch between npm official and China mainland mirror registries, toggle auto-update checks, or trigger updates.

## 3 Installation

### 3.1 Install from Plugins (upstream `dsh-session-manager`, not this fork)

In DSH, open **Plugins**, search for `dsh-session-manager` (the upstream npm package) and install it. This method works in the official Web UI and Desktop app. This fork uses a different package name and distribution channel (`@zhang/dsh-session-manager`, self-built tgz), so this method does **not** install the fork; see 3.4.

### 3.2 Upstream Third-Party Plugin Markets

The upstream project is listed in [dsh-market](https://github.com/dsh-market/dsh-market) and [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin). Those listings and install commands refer to the upstream official package, not this fork.

### 3.3 Install the Upstream Package into the Web Profile via CLI

```powershell
# upstream npm package
dsh plugin --profile web add npm:dsh-session-manager
# upstream GitHub repository
dsh plugin --profile web add github:hkkz9522/dsh-session-manager
```

Restart DSH Web after installation. If the page still loads an older client bundle, use `Ctrl+Shift+R`. The `desktop` profile is managed by the Desktop app and is not modified with the regular `dsh` CLI.

### 3.4 This Fork: Build, Install and Local Development

This fork ships `@zhang/dsh-session-manager` as `zhang-dsh-session-manager-<version>.tgz` (currently 0.12.6), is not published to npm, and is installed from a local tgz:

```powershell
# 1) Pack from the plugin source directory (Node / pnpm from DSH's bundled runtime, Node 24)
$node = 'D:\01_DevelopmentTool\16_DeepSeekHarness-Data_01\dsh-home\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
$pnpm = 'D:\01_DevelopmentTool\16_DeepSeekHarness-Data_01\dsh-home\dsh-runtimes\dsh-primary-runtime\dependencies\pnpm\bin\pnpm.mjs'
$dist = 'D:\01_DevelopmentTool\16_DeepSeekHarness-Data_01\plugins\dist'
& $node $pnpm pack --pack-destination $dist
```

2) In DSH's plugin manager, first `remove_bundle` `@zhang/dsh-session-manager`, then `install_bundle` `file:D:/01_DevelopmentTool/16_DeepSeekHarness-Data_01/plugins/dist/zhang-dsh-session-manager-0.12.6.tgz`; both operations must report `application: applied`. **Do not install with `link:`** (removal can empty the source directory).

3) Effect: changes to `lib/index.js` (Host) need a DSH restart; changes to `lib/client.js` (Client) need only a page reload; `cordis.patch.yml` needs a restart. After install, confirm the version in `profiles\desktop\node_modules\@zhang\dsh-session-manager\package.json`.

For this fork the tgz workflow above is the supported release loop; it does not rely on HMR or linked checkouts.

## 4 Safety and behavior

- **Deletion is permanent**, so the UI always asks for confirmation. The API checks the session ID, directory boundary and artifact header before deletion; traversal, symlinks and junctions are refused.
- **Delete preview token (0.12.1)**: `/delete-preview` (GET/POST) returns a one-time `previewToken` required by `/delete` and batch delete; a missing token returns 409 `delete-preview-required`. Tokens are bound to the peer, route, target ID list and a 2-minute lifetime, and are invalidated on use. Subagent sessions created after the preview fall outside the allowed scope and cause a 409 refusal, so confirming A can never delete A+B.
- Move and preset migration keep the live session / agent alive; only deletion cancels and disposes the session. Move updates the stored `cwd` and the existing live writer's header.
- The management list hides subagent sessions and the move API rejects them. Blank sessions without a persisted artifact cannot be moved.
- Cold rewrites preserve the artifact's stored format (V1 / V2 / V3 / V4 are all readable; the plugin never forces an upgrade). Moves and rewrites refuse corrupt / truncated Zstd logs or JSONL logs with incomplete final lines instead of publishing partial history.
- Preset migration separates backup, publication and rollback. If rollback fails, recovery files are retained and their paths are included in the error; do not remove them.
- **Workspace archiving rollback protection**: archiving is refused if active sessions are present, and batch session archiving automatically rolls back on partial failures to preserve state consistency.
- On startup, sessions whose `cwd` names a registered workspace but whose membership record is missing are re-registered through the official DSH API (idempotent). Incomplete scans skip pruning only: existing membership is never dropped, and live sessions or memberships added during the scan are always preserved.
- Plugin mutations are serialized per session and request bodies are limited to 64 KiB. This queue supplements, rather than replaces, DSH's own persistence coordination.
- **Authentication delegated to DSH (since 0.10.3)**: All `/session-manager/api/*` routes register with `auth: "required"`; DSH `webServer` authenticates the request and passes the authenticated `peer` as the handler's third argument. The plugin no longer calls `connection.admit()`. A missing `peer` or unavailable host service fails closed (HTTP 503). The old implementation depended on the dotted internal service `connection.authentication`, which DSH began rejecting after the 2026-11-23 upgrade tightened injection validation, so this fork removed it.

## 5 Compatibility

The table below lists compatible version combinations between DeepSeek Harness (DSH) and `dsh-session-manager`.

| DeepSeek Harness (DSH) | dsh-session-manager | Environment |
| :--- | :--- | :--- |
| **0.4.0-alpha.1** (this fork, installed 2026-12-23) | fork `0.12.6` (adapted since 0.12.2) | Desktop |
| **v0.2.2-rc.3** | `0.7.8`, `0.7.7` | Desktop |
| **v0.2.2-rc.1** | `0.7.6` | Desktop |
| **v0.2.1-rc.2** | `0.7.5`, `0.7.4`, `0.7.3`, `0.7.2` | Desktop |
| **v0.2.0-rc.2** | `0.7.1`, `0.7.0`, `0.6.4`, `0.6.3`, `0.6.2`, `0.5.4` | Desktop |
| **v0.1.7-rc.2** | `0.5.3` | Desktop / Web UI |
| **v0.1.7-rc.1** | `0.5.2` | Desktop / Web UI |
| **v0.1.6-alpha.2** | `0.5.1` | Web UI |
| **v0.1.5-rc.2** | `0.4.11` | Web UI |
| **v0.1.5-rc.1** | `0.4.10`, `0.4.9`, `0.4.7` | Web UI |
| **v0.1.3-alpha.2** | `0.4.6`, `0.4.4`, `0.4.1` | Web UI |
| **v0.1.2-rc.1** | `0.4.0` | Web UI |
| **v0.1.0-rc.7** | `0.1.2`, `0.1.1`, `0.1.0` | Web UI |

When using a standalone DSH CLI/runtime, Node.js 22.15+ (22.x) or 24+ is required for built-in Zstd support. The official Desktop app ships and manages its matching runtime separately.

This is a Cordis plugin and declares `cordis: ">=4.0.0-rc <5"` as its peer dependency.

## 6 Development

- `lib/index.js` is the host-side ESM plugin (hand-written JS); `lib/client.js` is the client UI bundle. No build step is required.
- Fork baseline (2026-12-24, 0.12.6): run `node scripts/run-tests.mjs` with DSH's bundled Node → **742 tests / 740 pass / 0 fail / 2 skip** (about 3.6 s). In this environment run the script directly with Node; `npm test` injects `NPM_CONFIG_REGISTRY=registry.npmmirror.com`, which makes 3 host tests related to the npm registry fail spuriously.
- Before submitting, run `node --check lib/index.js`, `node --check lib/client.js`, `node scripts/run-tests.mjs` and `git diff --check`.
- Tests use isolated temporary directories and the real plugin entry point, never real sessions. Upstream CI runs these checks on Windows / Linux with Node 22.15.0 / 24.

Optional integration check: run `node scripts/smoke-test.mjs` against a running DSH Web-profile test instance. It contacts a real service and is not part of the default unit test suite.

Release history is in [CHANGELOG.md](CHANGELOG.md).

## 7 Acknowledgments

Thanks to everyone who installs and uses dsh-session-manager, and to the people who file issues and open pull requests to help improve it. Suggestions and feedback are welcome.

## 8 License

[MIT](LICENSE)
