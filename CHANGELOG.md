# Changelog

All notable changes to this project will be documented in this file.

## 0.12.6 — 2026-12-24

- **fix(panel)**: 会话管理面板「已归档」筛选看不到已归档会话。根因：面板用的 `props.useSessions` 是宿主标准 hook，绑定在已被 `installSessionsModel` 过滤过的 `sessions.list` 上，归档会话被从 `ids`/`byId` 移除后，面板也拿不到了。修法：面板仍通过宿主 hook 订阅以获得重渲染，但渲染数据改读 `workspaceArchiveStore.rawSessionsSnapshot()`（未过滤的原始快照）；`useWorkspaces` 不变，`archivedSessionIds` 仍由宿主快照提供。归档会话重新出现在面板里，可查看/取消归档；侧边栏仍不显示归档会话。
- **test**: 全量 **742 项 / 740 通过 / 0 失败**。

## 0.12.5 — 2026-12-24

- **fix(archive)**: 归档会话在侧边栏仍原地置灰——补上 `byId` 过滤。DSH 侧边栏分组（`tree.ts:groupByWorkspace`）遍历 `workspace.sessionIds` 后用 `list.byId[id]` 取会话摘要，**不看 `list.ids`**；0.12.4 只过滤了 `ids`，所以工作区组里的会员仍能解析出来。现在 `getSessionsView()` 同时从 `byId` 移除归档会话（`projectionsBySession` 等其它字段保留）；插件面板仍读原始快照（`rawSessionsSnapshot()` 的 `byId` 保留），可见并可取消归档。
- **test**: 回归用例补断言——归档后侧边栏 `byId` 不含该会话、插件面板原始快照仍含它；全量 **742 项 / 740 通过 / 0 失败**。

## 0.12.4 — 2026-12-24

- **fix(archive)**: 归档会话后不再在 DSH 侧边栏置灰显示，而是从侧边栏会话快照的 `ids` 中真正隐藏（用户要求「归档后就不在工作区展示，和以前一样」）。根因：DSH 0.4 的 `archivedFilter` 为 `show` 时归档会话原地置灰；该视图状态属于 DSH 私有 view store（`dsh.workspace.view.v5`），插件无法改写。修法：`hiddenSessionIds()` 并入 `rawSnapshot().archivedSessionIds`，`getSessionsView()` 把归档会话从侧边栏会话列表过滤掉（`byId` 保留）；插件自己的面板读原始快照，仍显示「已归档」徽章并可取消归档。`installWorkspaceModel` 的 `wrappedSubscribe` 在 DSH 原生工作区通知时同时唤醒会话订阅者，归档后立即重算并移除该行。
- **test**: 新增 1 项回归用例（单独归档会话从侧边栏 sessions 快照消失、插件面板保留、取消归档后恢复）。全量 **742 项 / 740 通过 / 0 失败**。

## 0.12.3 — 2026-12-16

- **fix(version)**: `lib/index.js` 中三处 `adapter.pluginVersion() || "0.11.0"` 的版本兜底值更新为 `0.12.2`（当前版本；`pluginVersion()` 读不到版本时才会用到），避免 `/update/check`、`/update/install`、`/update/status` 在异常路径上报告错误的当前版本。
- **docs**: 同步开发文档（`DSH会话开发\DSH会话插件开发.md`）：版本/测试数/打包产物名更新到 0.12.2，补 0.12.0–0.12.2 演进、6.10（删除预览凭据）与 6.11（工作区归档未分组）两节，更新路由表与文件清单，删减重复的目录编码说明和会话涂色大段设计详情。

## 0.12.2 — 2026-12-16

修复工作区归档相关缺陷（上游 v0.8.1 未修其中「未分组」根因，本 fork 自行修）：

- **fix(workspace)**: 归档工作区后其会话落入「未分组」的问题。根因：插件为隐藏工作区把归档工作区从 `workspaces` 快照的 `items` 移除，而 DSH 侧边栏的分组只认 `workspaces.sessionIds`（`tree.ts:groupByWorkspace` / `WorkspaceBrowser.tsx:ungroupedMemberIds`）；侧边栏切到「显示已归档 / 仅已归档」时这些会话成为 stray → 显示为「未分组」。修法：同时包装 `sessions.list`（`installSessionsModel`），把归档工作区的会话从侧边栏会话快照的 `ids` 中过滤掉；插件自己的面板仍读原始快照（保留「工作区已归档」徽章与管理能力）。
- **fix(workspace)**: `syncFromHost` 改为完整同步——删除 host 已不存在的记录，并对 `sessionIds` / `pending` 做内容比较（此前只比长度）；busy 中的工作区跳过同步避免并发覆盖。
- **fix(workspace)**: `executeUnarchiveWorkspace`：当 `raw.archivedSessionIds` 缺失（`installWorkspaceModel` 未包装模型时 `rawSnapshot()` 无该字段）不再把所有会话当成已归档跳过——只有确认不在归档集合中才跳过。
- **fix(workspace)**: host 持久化结果校验——`/workspace-archive` 或 `/workspace-unarchive` 返回 `ok !== true` 时不再静默成功：归档失败回滚本次已归档会话并移除本地记录；取消归档失败恢复本地记录并提示。
- **test**: 新增 3 项回归用例——归档工作区的会话从侧边栏会话快照消失且插件面板保留、`syncFromHost` 删除 host 已移除记录、host 持久化失败回滚。

## 0.12.1 — 2026-11-30

从上游 v0.7.9–v0.7.12 移植**删除 / 级联删除**相关的全部加固。这是本 fork 与上游差异最大的一块，也是唯一不可逆的操作。

- **feat(delete)**: 删除（单条 + 批量）现在要求**一次性预览凭据**（上游 #66）。
  - 新增 `deletePreviews`（内存 Map，上限 256 条）+ `issueDeletePreview` / `consumeDeletePreview`。
  - 凭据用 `randomBytes(32)` 签发，绑定**peer.id + 路由（`/delete` 或 `/batch`）+ 目标 ID 列表 + 2 分钟有效期**，消费即失效。
  - `/delete-preview` 现在同时支持 GET 与 POST，并返回 `previewToken`。
  - `/delete` 与 `/batch`（delete 分支）缺凭据一律 **409 `delete-preview-required`**，一个都不删。
  - 客户端把 token 一路传下去：单删改 `onRemove(sessionId, previewToken)`，批量改 `runBatch({..., previewToken})`；两处 `confirmPreviewState` 都保存 token，拿不到 token 时确认按钮保持禁用（而不是点下去才失败）。
- **feat(delete)**: 级联范围校验。`deleteSession` 新增 `options.allowed`；预览之后新长出来的子会话不在确认范围内 → 拒绝删除（409 `"子会话范围已变化，请重新预览"`）。这是「用户确认的是 A，就不能删成 A+B」。
- **fix(delete)**: 去掉级联删除中子会话归档记录的**重复清理**（上游 v0.7.10）。每个子会话走 `deleteSession` 时末尾已统一清过一次，外层再清一遍是重复调用。
- **feat(delete)**: 删除完成后用 `ctx.parallel("session-manager/session-deleted", { sessionId })` 通知第三方插件，3 秒上限（`awaitWithTimeout`），超时/抛错只记 warning，不影响删除结论。
- **fix(scan)**: `scanSessionHeaders` 容忍 DSH 留下的**空会话目录**（上游 #71）。此前空目录或只含已释放 `session.lock` 的目录会让扫描 `complete=false`，进而阻断所有删除预览。**保留本 fork 的项目目录白名单**（只认 `--xx--` 与 `_no-cwd`），两者叠加。
- **compat**: `lib/compat/session-lifecycle.js` 拆出 `awaitWithTimeout`，`awaitSessionStep` 复用它；超时错误仍带 `session-teardown-timeout`。
- **test**: mock 修正——`test/helpers/plugin-harness.mjs` 的默认 peer 补 `id`（真实 `PeerScope.id` 是必填 `PeerId`，见 `dsh-typert-protocol/src/types.ts`）；新增 `previewToken()` / `deleteWithPreview()` / `batchDeleteWithPreview()` 三个辅助方法，让测试走真实客户端流程。
- **test**: 新增 4 项级联安全用例——预览后新增子会话被拒且三个会话文件都完好、无凭据删除被拒、凭据一次性且绑路由、跨 peer 凭据被拒。全量 **738 项 / 736 通过 / 0 失败**。
- **未采纳（重要）**：上游把冷会话删除后的通知改成了 `ctx.emit("api-session/removed", ...)`，**本 fork 不采用**。实测 DSH 的 `api-session-controller/src/index.ts` 已有 `ctx.on('session/disposed', (s) => ctx.emit('api-session/removed', s.id))`——宿主自己做这层转换，再发一次会重复。保留本 fork 原有的 `session/disposed`，且仍在 unlink **之前**发（发送失败即不删文件）。

## 0.12.0 — 2026-11-24

- **feat(ui)**: 去掉会话管理窗口标题栏左侧的**两个图标**——GitHub 仓库入口与 npm 更新入口（`sm-panelHeaderLeft` 整块）。
  - 原因：本 fork 不再对接上游仓库与上游更新源，头部这两个入口只会把用户带到别人的仓库/版本线上，属于死链。
  - 连带清理：`sm-panelHeaderGithub` / `sm-panelHeaderWhale` / `sm-panelHeaderLeft` 三条 CSS 及其 focus 归一化选择器、`WhaleIcon` 别名与 `exports.WhaleIcon`、面板里已无用的 `updateState` 订阅（`sm-panelHeaderWhale` 的小红点/转圈同样移除）；`@keyframes sm-spin` 保留（Settings 卡片开关仍在用）。
  - **更新相关功能一个没删**：设置卡片里的检查更新、更新按钮、安装源选择、自动检查开关、弹窗透明度都还在；面板打开时的自动静默检查（`panelStore.set` → `maybeAutoCheck`）也保留。
- **test**: `client-panel-filters` 的头部布局用例从"左侧有 GitHub 锚点"改为"头部不得再出现这两个类名"；`client-update-dialog` 的"header 有 Whale 按钮"用例改为"header 不得渲染更新图标"。
- **docs**: README / README.zh 的「检查更新」条目改为说明入口只在设置卡片。
- **test**: 全量 **734 项 / 732 通过 / 2 跳过**（`node scripts/run-tests.mjs`）。注意 `npm test` 会被 npm 注入的 `NPM_CONFIG_REGISTRY` 影响，`update-endpoint` 有 3 项与本次改动无关的失败。

## 0.11.0 — 2026-11-23

- **feat(orphan-scan)**: 孤儿自检新增**第四类可清理项 —— 悬空置顶（`dangling-pin`）**。
  - 判定：在 `workspace.json` 的 `global.pinnedSessionIds` 里、但磁盘上已无该会话。
  - 背景：2026-11-23 实测发现置顶集残留一条已删会话 ID（`session-66085050-…`），存在很久未被发现——自检原先只查 缓存/归档/注解，**漏了置顶**。
  - `scanOrphans` 新增 `pinnedSessionIds` 入参；`summary` 新增 `pinned` 总数；`byKind` 新增 `dangling-pin`。
  - `cleanOrphans` 新增 `pinnedSessionIds` 入参与 `writePinned` 回调；返回值新增 `removed.pinned` 与 `nextPinnedSessionIds`。
  - 写回走与归档集相同的 `workspaceRegistry.setState` 路径，并同样做**回读校验**（写回未生效即报错，不静默成功）。
  - UI：`problems` 结果框新增「悬空置顶记录」分组；清理完成视图也会列出该类。
- **test**: `test/orphan-scan.test.mjs` 新增 8 个置顶用例（检测、可清理标记、写回过滤、缺回调报错、回调抛错、dryRun、与归档独立、去重）。全量 **734 项 / 732 通过 / 2 跳过**。
- **冒烟**: 真实环境验证 13 项全过——基线扫描干净、注入假置顶能被发现、扫描全程只读（未改 `workspace.json`）、移除后恢复。
  - 说明：只往传入数组里加假 id，不直接改磁盘文件，避免 `workspaceRegistry` 内存态与磁盘不同步。
- **compat**: DSH 2026-11-23 安装版。

## 0.10.3 — 2026-11-23

- **fix(auth)**: 修复 DSH 升级后**所有需身份的操作（删除、归档、移动…）全部 403** 的问题。
  - 症状：`认证检查失败: cannot get property "connection.authentication" without inject`。
  - 根因：插件旧实现自己调 `connection.admit(req)` 鉴权，而 `HostConnectionService` 内部读的是 `ctx['connection.authentication']`（`dsh-client-connection/src/rpc-host.ts:82`）——这是带点号的**内部服务名**，Cordis 要求调用方 `inject` 里显式声明它。插件只声明了 `"connection"`，DSH 2026-11-23 升级收紧校验后每次请求都抛错。
  - 修法：**不再自己鉴权**。改用 `dsh-host-webserver` 的路由契约——注册时声明 `auth: "required"`（缺省即 required），宿主完成 Host/Origin/Peer 校验，未通过直接 503/401；通过后 `handler(req, res, peer)` 收到已认证身份（`src/index.ts:123-125, 644, 786-792`）。
  - 连带：`inject` 删除 `"connection"`；删除整段 `authenticateApiRequest`（约 60 行）。插件不再依赖任何 DSH 内部服务名。
- **test**: `test/helpers/plugin-harness.mjs` 的 webServer mock 改为复刻官方鉴权语义（记住 `route.auth`，`required` 且无 `peer` 时由宿主拒绝、不调 handler）。`request()` 新增第六参 `{ peer, anonymous }`。
  - **修 mock 而非放松代码**：fail-closed 是对的安全策略，为迁就测试而放松等于把漏洞留给生产。
- **test**: `issue-43-api-auth.test.mjs` 整体重写（11 → 10 个用例），从"测 `admit` 各分支"改为验证新契约：路由必须声明 `auth`、匿名进不了 handler、被拒请求无副作用、拒绝先于请求体解析、插件不再 inject `connection`、所有端点同一道 auth。
- **test**: 全量 **725 项 / 723 通过 / 2 跳过**。
- **compat**: DSH 2026-11-23 安装版（`app.asar` 208 MB → 214 MB，44.11.5）。

## 0.10.2 — 2026-11-16

- **fix(ui)**: 弹窗只显示"顶部变暗"、看不到对话框。标题栏容器带 `transform` / `overflow`，浏览器会把 `position: fixed` 的后代当作相对该容器的包含块，遮罩被裁在标题栏那一条里。全部弹层改走 `orphanPortal()`，渲染进 `#dsh-session-manager-overlay-root`（`document.body` 下、`position:fixed; inset:0`），并各自补 `pointerEvents: "auto"`（该 root 本身是 `pointer-events: none`，否则看得见点不着）。
- **fix(ui)**: 清理失败却显示"清理完成"。`cleanOrphans` 本来就把失败记进 `failures` 并把计数归零，但 UI 未展示，用户以为全清了、实际有残留。现在结果框会显示「有 N 项未能清理」并逐条列出原因。
- **fix(archive)**: `writeArchived` 写完后增加**回读校验**——归档集没真正落地就抛错，不再静默成功。触发场景是 `workspaceRegistry` 内存态与磁盘不同步（如绕过服务直接改 `workspace.json`），此时 `setState` 是空操作。
- **test**: 全量 **726 项 / 724 通过 / 2 跳过**。
- **已验证**: owner 在真实环境点按钮完成"扫描 3 条孤儿缓存 → 清理（不备份）"，缓存全部消失、磁盘会话数与缓存数回到 28=28、归档集/置顶集/真实注解均未受影响。
- **compat**: DSH Desktop 0.2.2-rc.3。

## 0.10.0 — 2026-11-16

- **feat(ui)**: 孤儿数据自检有了 UI 入口（此前 0.9.0 只有 HTTP 端点，无界面）。
  - 标题栏 `conversation.session.header.actions` 插槽新增放大镜按钮，位置在**归档图标左侧**；尺寸与其它按钮一致（28×28 / 14×14 / 1.9 描边），悬停提示「孤儿会话自检」。
  - 点击先弹**确认框**：说明检查哪三类数据，并强调"扫描只读、不修改任何文件"。
  - 结果框承载四种形态：`healthy` / `problems` / `onlyMissing` / `incomplete`，外加清理完成态。`problems` 下按类型分组，孤儿缓存列出标题、体积、日期（超 5 条折叠），悬空归档/标记列出 ID。
- **feat(clean)**: 清理支持两条路径，由新字段 `backup` 区分。
  - `backup: true` —— **清理并备份**（主路径，蓝色实心按钮），备份到 `$DSH_HOME/dsh-session-manager/orphan-backups/<stamp>/`。
  - `backup: false` —— **清理会话**（红色描边按钮），不创建任何备份。这是危险动作：孤儿缓存里的 `turnOutline` 可能是该对话的最后一份副本，故 UI 上强制**二次确认**，确认框明确写清"删除后无法恢复，也没有回滚途径"。
  - 缺省不传 `backup` 时沿用旧行为（给了 `backupRoot` 就备份），保证既有调用方不回归。
  - `cleanOrphans` 返回值新增 `backedUp`；不备份时 `backup: null`，供 UI 准确提示"数据已永久删除"。
- **fix(scan)**: `listDiskSessions` 遇到 `sessions` 根目录不可读（`EACCES` / `ENOTDIR` 等）时不再抛异常，改为收集为 error 并让 `complete: false`，由上层按既有契约拒绝清理——避免"扫描抛错导致整条删除链路中断"。
- **fix(ui)**: 全部改用 DSH 已声明的主题 token。此前误用了 6 个不存在的名字（如 `--dsw-alias-state-warning`，DSH 实际是 `warn` 而非 `warning`）；`var()` 对不存在的 token 会静默回退到硬编码字面量，导致主题切换失效。由 `test/client-theme-tokens.test.mjs` 的白名单守住。
- **test**: 新增 5 个 `backup` 语义用例；全量 **726 项 / 724 通过 / 2 跳过**。
- **冒烟**: 真实环境造会话 → 删除 → 自检 → 清理全链路 **27 项通过**；不备份路径 **10 项通过**。
- **compat**: DSH Desktop 0.2.2-rc.3。

## 0.9.0 — 2026-11-16

- **feat(orphan-scan)**: 新增孤儿数据自检与清理（`lib/compat/orphan-scan.js` + 两个 HTTP 端点）。
  - `GET /orphan-scan` —— **只读**扫描，绝不写盘，返回四类问题清单：孤儿缓存行、缺失缓存行、悬空归档 ID、悬空注解。
  - `POST /orphan-clean` —— **显式**清理，必须传 `confirm: true`；支持 `dryRun: true` 预览；清理前强制备份到 `$DSH_HOME/dsh-session-manager/orphan-backups/<时间戳>/`。
  - 安全边界：扫描零副作用；扫描不完整（读目录出错）时拒绝清理；备份失败则中止且不删任何数据；只删"确认无对应会话"的条目，有会话的一律不动；`missing-cache` 类别只报告不删除（内核下次打开会自动补建）。
  - 路径逃逸防护复用 `projection-cache-delete.js` 的 `assertProjectionCachePath`。
  - 磁盘会话枚举沿用 0.8.0 的**项目目录白名单**（`--<编码 cwd>--` 与 `_no-cwd`），因此 `sessions/.dsh` 等杂项目录不会被误判成会话。
  - 背景：0.7.4 删会话不清投影缓存，实测堆积了 33 个含完整问答正文的孤儿行；0.8.0 修了"删除时清理"，但插件崩溃 / 手动改磁盘 / 版本回退 / 绕过插件删会话仍会攒残留，故补一个程序化的自检入口。
- **test**: 新增 `test/orphan-scan.test.mjs`（12 个用例），覆盖四类检测、只读性、confirm 强制、dryRun、备份失败中止、存活数据不受影响。全量 **721 项 / 719 通过 / 2 跳过**。
- **compat**: DSH Desktop 0.2.2-rc.3。

## 0.8.0 — 2026-11-16（我方维护起点）

从本版本起，本仓库以自建包为准独立维护（fork 自 `hkkz9522/dsh-session-manager`，本仓库 `mr-zhok/dsh-session-manager`）。

- **fix(client)**: 修复包名改造后**整个客户端 UI 消失**的问题（标题栏的删除/归档等操作、侧栏底部的「会话与工作区」入口全部不见，且无任何报错）。
  - 根因：`lib/client.js` 的 `window.__ModuleLoader__.load({ id })` 仍是旧值 `dsh-session-manager`，而 `package.json` 的 `name` 已改为 `@zhang/dsh-session-manager`。DSH 的客户端模块系统（`dsh-client-modules` 的 `stripClientSuffix`）把 graph row 归一化到裸包名后再与注册 id 匹配，两者对不上时模块被**静默丢弃**——宿主半边照常运行，所以日志无异常。
  - 修复：`load({ id })` 同步为 `@zhang/dsh-session-manager`。
  - 防回归：新增 `test/package-name-consistency.test.mjs`，钉死四处包名必须一致（`package.json` name、`lib/index.js` 的 `export const name`、`cordis.patch.yml` 的 name、`lib/client.js` 的 load id），并校验 `exports['./client']` 与 `dsh.client` 声明存在。
- **feat(package)**: 包名由 `dsh-session-manager` 改为 `@zhang/dsh-session-manager`，以自建 tgz 分发（`zhang-dsh-session-manager-0.8.0.tgz`）。
  - `lib/index.js` 的 `export const name` 与 `cordis.patch.yml` 的 `name` 同步更新。
  - **运行时标识保持不变**：数据目录仍是 `$DSH_HOME\dsh-session-manager\`，slot key、CSS 前缀、localStorage key、BroadcastChannel、更新状态文件 `.dsh-session-manager-update.json` 均未改动，因此升级不会丢收藏/标签/备注，也不会打断已有客户端状态。
  - `verifyInstalledPackage` 同时兼容新旧安装目录（`node_modules/@zhang/dsh-session-manager` 与旧 `node_modules/dsh-session-manager`）。
  - `detectPluginSource` 通过新增的 `PACKAGE_NAMES` 同时识别新旧包名，从 npm 旧版迁移过来的安装仍能被正确归类。
- **fix(scan)**: 修复删除会话被"扫描子智能体会话失败 (元数据不完整)"阻断的问题。
  - 根因：`scanSessionHeaders` 把 `sessions\` 下**任意**子目录都当项目目录扫描。`$DSH_HOME\sessions\.dsh\`（记忆系统写入的目录）里没有会话工件，被记为"无法完整读取会话目录"，使 `complete=false`，随后 `findDescendantSubagents` 抛错，删除流程与其后的启动对账全部中止。
  - 修复：改为**项目目录白名单**——只扫 `--<编码后的 cwd>--` 与 `_no-cwd`，其余目录一律跳过。选白名单而非黑名单，将来 `sessions\` 下再出现别的杂项目录也无需再打补丁。
  - 该补丁此前存在于本机安装的 0.7.4 npm 包（注释 `[local patch 2026-10-21]`），但从未进入上游 git 历史；本次随整体升级到 0.7.8 时丢失，现重新落回源码。
- **chore(version)**: 同步 `lib/client.js` 的 `CURRENT_VERSION`、`lib/index.js` 的 build marker 与 `pluginVersion()` 兜底值为 `0.8.0`；测试改为从 `package.json` 动态读取版本，避免每次升版本都要改断言。
- **test**: 709 项，707 通过 / 2 跳过。
- **compat**: DSH Desktop 0.2.2-rc.3。

## 0.7.8 — 2026-11-14

- Fix deletion invalidating the host's Agent context: cancel work and await the public idle interface instead of disposing the host-owned scope. Preserve writer retirement and deletion safety checks (#59).
- Add a Switch preset action to the session header and compact More menu, reusing the prepared preset dialog. Preset switching is refused while a session is active and is never queued for a later turn (#58).
- Preserve detailed error messages in header action notifications.
- Align header, compact-menu, and session-panel action ordering. Render the compact menu in the shared overlay to escape title-bar clipping and stacking contexts, with viewport bounds, inside-click handling, and top-layer Escape dismissal.

## 0.7.7 — 2026-11-14

- Await Agent teardown and session writer retirement before deletion; stop on flush/close errors or timeouts instead of relying on a fixed 200 ms delay.
- Refuse unsafe cross-workspace rehoming of Worktree-associated sessions and Git indirection checkouts while preserving project directories and branches.
- Prefer the host's native `updateBundle` operation, preserve install-source protection and verification, and report host rollback/recovery results without performing a second rollback. Older hosts retain the existing update path.
- Fix projection cache cleanup when the configured DSH home is a junction or symbolic link. Resolve the home root while continuing to reject links inside cache paths (#56).
- Keep dropdown menus within the visible viewport during zoom and soft-keyboard use, normalize WebKit anchor coordinates, and dismiss menus when the visual viewport resizes or pans.
- Prepare preset choices before opening the migration dialog, matching the move dialog's ready-to-use dropdown. Show preparation on the action button, support cancellation and retries, and focus without scrolling the page.
- Add coverage for rc.3 cold-imported conversations without an Agent preset or origin, including refresh, original creation-time sorting, opening, deletion preview, and cache cleanup.
- Extend the official cache/storage integration test to target exact DSH versions, including `0.2.2-rc.3`.

## 0.7.6 — 2026-11-13

- Fix conditional React hooks in the session header and move dialog (#49).
- Open sessions from their titles in the management panel and remove the redundant Open button (#54).
- Display Migrate preset as an icon button with a hover description, accessible label, and active state, matching the other row actions.
- Use the shared DSH tooltip for session row priority badges instead of the browser's native title tooltip.
- Stream session headers from first Zstd frames larger than 1 MiB, whether compressed or decompressed, without buffering the entire frame output. Preserve the header-line size limit and validate the complete first frame and its checksum before accepting the header (#53).
- Delete projection checkpoints through the host storage queue for single, batch, and cascaded subagent deletion. Prevent delayed writes from recreating deleted lifecycle records, and remove matching entries from the retained legacy cache with locking and atomic replacement. Report cleanup failures without hiding successful session deletion (#50, #55).
- Add regression tests and an optional integration test using the exact DSH `0.2.2-rc.1` cache and storage packages.
- Manually verified with the official DSH Desktop `0.2.2-rc.1`.

## 0.7.5 — 2026-10-22

- **fix(security)**: Enforce centralized API authentication on all `/session-manager/api/*` routes using DSH official `ctx.connection.admit(req)`. Enforce strict Owner-only authorization (`peer.principal.kind === "owner"`), reject untrusted, unauthenticated, empty, or non-owner requests before body reading and database queries, and fail closed with HTTP 503 (`auth-unavailable`) if connection service is missing or unready, preventing unauthorized access across public tunnels, reverse proxies, and local networks (#43).
- **fix(move)**: Synchronize the effective `workingDirectory` projection upon moving sessions across workspaces. For active sessions, call official `workingDirectory.set(agent, path)` when active or fall back to appending `working-directory/change` events to fold the projection in real time, and flush to disk via projection cache; for cold sessions, rewrite headers when un-diverged or append change events for sequential logs. For unmigrated packed rows with conflicting historical working-directory events, safely refuse moves with HTTP 409 (`working-directory-sync-unsafe`) before any file write to prevent destination directory drift upon restart (#42).
- **fix(ui)**: Align session header action buttons with native DSH session title bar style: unify height to 28px, remove idle border and background (transparent ghost buttons), add standard 6px border-radius, use official hover and active tokens, style danger buttons cleanly, and replace raw Unicode emojis with crisp 14×14 SVG vector icons (#44).
- **fix(ui)**: Optimize session header and manager panel layout: set header slot order to 0 to sit immediately after static session preset and team entries and before dynamic subagent and task status indicators; switch header action buttons to a fixed-width (flex-shrink: 0, 28px square) icon-only layout with corner priority badge; in session manager panel row actions, convert buttons matching header (archive, favorite, review, edit, move, delete) to clean icon-only buttons with hover tooltips while keeping non-header ("Open", "Migrate") and bulk action buttons with visible text labels (#46).
- **test**: Add comprehensive test suites for API authentication gating (`issue-43-api-auth.test.mjs`), cross-workspace working directory synchronization (`issue-42-working-directory-after-move.test.mjs`), header action button styling with SVG vector icons (`issue-44-header-styles.test.mjs`), and header/panel row layout optimization (`issue-46-header-layout.test.mjs`).
- **compat**: Compatible with DSH Desktop v0.2.1-rc.2 (and v0.2.0-rc.2).

## 0.7.4 — 2026-10-20

- **fix(workspace)**: Repair workspace session membership on DSH 0.2.x. New and forked sessions are now attributed to the workspace owning their `cwd` as soon as the session is announced (runtime repair, no restart needed), and historical sessions whose `cwd` matches a registered workspace are re-registered on startup — all through the official DSH workspace entity API (#41).
- **fix(move)**: "Move to workspace" on a session whose `cwd` already equals the target workspace path now repairs the missing membership instead of returning a silent no-op. The response reports whether a membership was written (`attached`); the artifact's content, size and mtime are untouched and running sessions are never restarted (#41).
- **fix(compat)**: Resolve the DSH home through the official `$DSH_HOME` → `~/.dsh` order (tilde-expanded, absolute) when the `dshHomePath` service is not visible to the plugin scope, so session scans and stores work with a custom DSH home (#41).
- **fix(workspace)**: Read durable workspace membership from the registry record instead of the runtime-filtered projection when deleting sessions, so stale runtime indexes can no longer leave dead entries behind.
- **test**: Add regression coverage for runtime new/forked session attribution, boot repair, same-path move repair (including artifact byte/size/mtime invariants), idempotence, cross-workspace moves, cwd mismatch safety, incomplete-scan safety, restart stability, archived-session preservation, and custom DSH home resolution (#41).
- **compat**: Compatible with DSH Desktop v0.2.1-rc.2 (and v0.2.0-rc.2); workspace membership repair uses the official workspace registry entity API.
- **fix(safety)**: Workspace membership repair never migrates a session that is already accounted by another workspace: such a conflict is refused with `409 workspace-membership-conflict` and both records stay untouched, because an account removed from a different workspace cannot be restored through the official API. Completing a missing membership still goes through the official `attachSession()` after its validation conditions (header readability, cwd resolution, canonical path equality) are pre-checked, so a predictable rejection fails before any write (#41).
- **fix(api)**: "Move to workspace" no longer reports success when a repair cannot be completed: hosts without the official `attachSession` API answer `501 workspace-attach-unavailable`, an unconfirmable membership state is refused, a membership conflict answers `409 workspace-membership-conflict`, and unsafe or failed repairs answer `500` with `workspace-repair-unsafe` / `workspace-repair-failed`. Successful repairs report `membership` (`already-member` / `attached`) next to the existing `moved` / `attached` fields (#41).

## 0.7.3 — 2026-10-18

- **fix(update)**: Fix built-in one-click update and resolve `cannot get property "remote" without inject` by routing update requests through the plugin's own Host API instead of client-side `remote.pluginManager`.
- **feat(update)**: Implement completely independent one-click self-update without relying on `dsh-market`. Support both HMR (`removeBundle` -> `installBundle` sequence with automatic rollback to previous version on failure) and non-HMR environments.
- **feat(update)**: Add persistent update status tracking (`.dsh-session-manager-update.json` in profile directory) and `GET /update/status` polling recovery, ensuring seamless result delivery even if the client connection is temporarily interrupted during HMR reload.
- **feat(update)**: Install source protection: automatically identify `linked` (local development) and `github` install sources to refuse npm package overwrites and protect local workspaces.
- **fix(update)**: Prevent accidental version downgrades with `400 not-upgrade` checks, properly handle `application: "failed"` responses from the bundle installer, and add post-install disk file/entry point verification.
- **fix(ui)**: Fix button hover contrast in light and dark themes: ensure `.sm-nativeDialogConfirm` retain blue background and white text when hovered.
- **test**: Add comprehensive regression tests covering update checking, install source protection, HMR safe self-update and automatic rollback, status polling recovery, and button hover styling.
- **compat**: Compatible with DSH Desktop V0.2.1-rc.2 (and V0.2.0-rc.2).

## 0.7.2 — 2026-10-17

- **fix(encoding)**: Correct session directory encoding and candidate matching for IM and non-UUID sessions (`encodeFsSessionSegment` matching DSH `encodeSegment` with `~XXXX` hex escapes). Support colons and non-alphanumeric characters in session IDs without directory traversal risks, distinguish project keys from session directory segments, and maintain multi-candidate fallback compatibility for existing sessions (#39).
- **fix(ui)**: Scope custom dropdown interceptor to Session Manager elements only (`getTargetSmSelect`), preventing global interception of third-party plugin selects and DSH native dropdowns and eliminating unwanted `preventDefault` / `stopPropagation` calls (#36).
- **fix(ui)**: Prevent scrolling within the custom select menu from closing the menu, enabling smooth wheel scrolling and scrollbar dragging across long option lists (PR #37).
- **fix(ui)**: Improve sidebar footer layout compatibility when multiple plugins inject actions into `sidebar.footer.action`. Apply scoped `flex-wrap: wrap` on the footer actions container and update `.sm-footerBtn-wide` to `flex: 1 1 100%`, preventing overlapping buttons and horizontal squishing without fragile CSS module hashes or targeting other plugins' private classes (#38).
- **compat**: Compatible with DSH Desktop V0.2.1-rc.2 (and V0.2.0-rc.2).

## 0.7.1 — 2026-10-15

- **fix(cache)**: Decouple boot-time workspace session membership reconciliation from projection cache reconstruction, preventing background event-loop blocking and watchdog recovery timeouts on large session libraries (#32).
- **fix(cache)**: Fix projection cache reconstruction error on packed rows (e.g. `tool-call-chunks` without sequential `seq`); prioritize official `adapter.openSessionRead()` logical events and safely skip unmigrated physical rows during disk fallback without triggering missing seq warnings (#32).
- **fix(move)**: Preserve source artifact filename and generation version when moving cold sessions across workspaces, preventing forged `version: 4` headers on unmigrated physical event content (#32).
- **fix(safety)**: Safely skip corrupted JSON lines and unresolvable seeded session boundaries during cache refold, preserving original session artifacts without poisoning projection caches (#32).
- **feat(perf)**: Introduce budget controls (50 sessions max, 2000ms timeout, 5MB artifact limit) and event-loop yielding (`setImmediate`) during boot projection cache sweeps (#32).
- **feat(update)**: Support on-demand silent update checks when opening session manager panel with a 6-hour interval, 30-minute failure cooldown, and concurrent request protection.
- **feat(ui)**: Refine settings card layout and preferences order (Auto-check -> Registry -> Opacity), harmonize control widths, and inline background opacity description hint.
- **test**: Add comprehensive regression tests covering packed rows, old format moves, cache hits/misses, large history library budget limits, post-move cache consistency (#32), and on-demand panel update checks.

## 0.7.0 — 2026-10-15

- **fix(ui)**: Unify select dropdown styling across all dialogs and panels with shadow-free custom floating menus, strictly align popup width with triggers, and isolate pointer events to eliminate duplicate native OS popups on Chromium.
- **fix(ui)**: Fix workspace bulk action buttons wrapping to next row when overflowing in English mode, preventing the unarchive button from exceeding the window boundary.
- **fix(ui)**: Align dropdown trigger box width and dropdown menu content width in workspace management panel.
- **fix(ui)**: Make workspace management toolbar buttons adaptively wrap when the window narrows, matching session management panel behavior.
- **feat(workspace)**: Automatically reveal and restore archived workspaces when creating a workspace with an identical directory path.
- **feat(workspace)**: Add Workspace Management tab to the Session Manager panel with dedicated search, active/archived filters, and update-time & alphabetical sorting.
- **feat(workspace)**: Support single and bulk workspace archiving via toggle switch and bulk actions without secondary confirmation.
- **fix(ui)**: Remove hover tooltip on workspace switch and stabilize layout against window jitter during hover and toggle.
- **ui**: Reorder workspace toolbar with sort dropdown placed after the active filter button, with responsive multi-row layout for bulk action controls.
- **ui**: Simplify select-all button label to "Select All Filtered" in both session and workspace management panels.
- **ui**: Remove duplicate "Reset Filters" button in the Session Management panel.
- **feat(workspace)**: Support workspace restoration, unarchiving only sessions archived during the workspace archive operation while keeping individually archived sessions intact.
- **feat(workspace)**: Support workspace bulk management with selection mode, row checkboxes, select-all/clear, and bulk archive/unarchive controls aligned on the same toolbar row as filters and sort.
- **feat(workspace)**: Consolidate workspace toolbar row layout placing sort dropdown, filter buttons, and bulk action buttons on a single harmonious row.
- **feat(workspace)**: Robust workspace and session update timestamp extraction supporting live member sessions, backend cache, and filesystem mtimes.
- **feat(sessions)**: Add Name Ascending (`name-asc`) and Name Descending (`name-desc`) sorting in both session management and workspace management.
- **ui**: Rename sidebar footer entry from "Sessions" to "Sessions & Workspaces".
- **feat(workspace)**: Integrate native DSH sidebar hiding via wrapped `workspaces.list.getSnapshot()`, filtering hidden workspaces and merging session IDs into `archivedSessionIds` so sessions never spill into "Ungrouped".
- **feat(workspace)**: Durable host-side persistence in `workspace-archives.v1.json` with file locking, and zero-flash synchronous `localStorage` caching with automatic migration from legacy `dsh-workspace-hide.hidden.v2`.
- **feat(safety)**: Refuse workspace archiving if any session has running activity, and implement automatic rollback on partial archive failures.
- **test**: Add comprehensive test suites covering workspace listing, search/filter/sort, toggle archiving/unarchiving, bulk mode and batch archive/unarchive, sidebar hiding, ungrouped isolation, running session safety, and failure rollbacks.

## 0.6.4 — 2026-10-13

- **fix(ui)**: Portal `SessionManagerPanel` into `#dsh-session-manager-overlay-root` to resolve overlay occlusion and interaction blocking by DSH sidebar/main view (#28).
- **fix(responsive)**: Align compact header menu item order with expanded state across folding modes, hide visible primary actions from menu in medium fold, open menu rightwards under 420px ultra-narrow view, and clamp dialog positioning to avoid left sidebar occlusion.
- **fix(ui)**: Close secondary dialogs in LIFO order on Escape, align action button styles, and unify tooltip wrappers.
- **fix(compat)**: Support DSH 0.2.0-rc.2+ 3-argument `coldSnapshot` signature, fixing log offset warnings and projection refresh after workspace move (#25).
- **fix(workspace)**: Sync sidebar state on archive/unarchive via official `uiWorkspace`/`workspaces` commands, unpin archived sessions, and stop active sessions on archive (#26).
- **test**: Add automated test coverage for issues #25, #26, and #28.
- **docs**: Streamline dialog opacity and theming documentation in README files.

## 0.6.3 — 2026-10-03

- **feat(settings)**: Add "Dialog opacity" preference (50%–100%) in Settings card to adjust plugin dialog background transparency without affecting text, borders, or controls (#23).
- **fix(theme)**: Directly consume official DSH `--dsw-alias-*` theme tokens instead of locally redefining them, removing hardcoded backgrounds and `!important` locks that broke custom themes (#23).
- **fix(theme)**: Subscribe to DSH `theme/change` event for reliable theme synchronization across light and dark modes.
- **fix(ui)**: Keep modal layers within DSH's 1000–1100 floating tier (`1020` panel, `1050` overlay root) so DSH tooltips remain visible above dialogs (#21).
- **fix(ui)**: Standardize dialog action buttons to 28px height with unified transparent border and hover styles.
- **fix(ui)**: Style dropdown `<option>` elements with DSH `--dsw-alias-bg-layer-3` to fix white popup backgrounds in dark mode.
- **fix(ui)**: Improve delete button contrast across custom themes using `--dsw-alias-button-floating-fill`.
- **fix(ui)**: Align AI prompt copy and import layout with standard field structure in Annotation dialog.
- **fix(css)**: Rewrite injected plugin stylesheet on reload to ensure styles update during client hot reloads.
- **test**: Add comprehensive test suites for dialog opacity, theme tokens, and z-index layering.
- **docs**: Clarify that validation is targeted primarily for the official DSH Desktop client.

## 0.6.2 — 2026-10-02

- **feat(update)**: Add self-update checking and installation workflow with header whale icon, modal `UpdateDialog`, and host API endpoints.
- **feat(settings)**: Add `SessionManagerSettingsCard` in DSH Settings with version info, auto-check toggle, update actions, and npm registry source selection (npm official or China mirror).
- **feat(ui)**: Add responsive container queries for header actions (720px / 520px) transitioning between full labels, 32×32 icon buttons, and overflow menu (`⋯`).
- **fix(ui)**: Reset main view to welcome screen when deleting the active session via `ctx.uiWorkspace.clearMain()`, matching archive behavior.
- **fix(ui)**: Mount dialogs into dedicated `#dsh-session-manager-overlay-root` with dynamic z-index stacking (`nextDialogZ()`) to escape ancestor stacking contexts (#19).
- **fix(ui)**: Render `FooterAction` directly as native buttons in wide/rail modes, eliminating duplicate container wrappers (#20).
- **fix(ui)**: Optimize title bar button ordering with Archive first and vertically centered icons.
- **fix(css)**: Remove unscoped global tooltip selectors (`[role=tooltip]`, `.bubble`) that interfered with DSH core message bubbles (#21).
- **test**: Add coverage for updates, settings card, responsive headers, registry switching, and active session deletion.

## 0.5.4 — 2026-09-30

- **docs**: Update project description and metadata to reflect official Web UI and Desktop app support; clarify client synchronization, install profiles, and runtime requirements.

## 0.5.3 — 2026-09-26

- **fix(ui)**: Forward translation function `t` to panel `MoveDialog` and unarchive archived sessions when opening from row (#17).
- **fix(persistence)**: Stamp `header.version` from target filename during `moveSession` to ensure valid headers on V4 artifacts (#18).
- **fix(ui)**: Display friendly `displayTitle` instead of raw ID in confirmation descriptions and avoid crashes in title-bar action lookups.
- **fix**: Strip UTF-8 BOM from `package.json` to prevent JSON parse errors.
- **test**: Add regression guards for issues #17 and #18.

## 0.5.2 — 2026-09-23

- **fix(bulk management)**: add a missing entry-point for batch operations with a new **Select** toolbar toggle in the panel header.
- **fix(bulk management)**: Remove duplicate return statement in `SessionManagerPanel` that prevented bulk dialogs from rendering.
- **feat(bulk management)**: Add multi-select checkboxes to session rows with a sticky bulk action bar for archiving, unarchiving, favorites, review flags, tags, priority, moving, and deletion.
- **feat(bulk management)**: Add batch preset migration action via `/preset-scan` and `/batch` endpoint.
- **fix(host)**: Fix Cordis dependency injection for `archiveSession`, resolve annotation accessor closure in `runBatchAction`, and add `unfavorite`/`unreview` to supported batch actions.
- **fix(ui)**: Position bulk dialogs consistently with other dialogs and apply proper dark theme styling.
- **feat(sessions)**: Prioritize `session.v4.jsonl.zstd` in artifact filename list for DSH 0.1.7+ compatibility.
- **test(bulk management)**: Add test coverage for bulk selection, actions, batch execution, and static invariants.

## 0.5.1 — 2026-09-18

- **feat(annotations)**: Add favorites, review-later flags, tags, multiline notes, and priority levels (1 highest to 5 lowest, default 3 Normal) with atomic persistence, conflict detection, and search/sort integration.
- **feat(annotations)**: Add opt-in AI assistance with **Copy Prompt** and **Import** JSON from clipboard, supporting schema validation, smart quote normalization, and repair heuristics.
- **feat(annotations)**: Add inline clear buttons for Tags and Note fields, and streamline dialog layout with unified textarea heights and locale-aware prompts.
- **feat(manager)**: Add case-insensitive title/ID search, workspace and ungrouped filters, creation time sorting, and count indicators.
- **fix(safety)**: Validate session IDs, directory containment, symlinks/junctions, and artifact identity before file operations; prevent overwriting occupied destinations.
- **fix(persistence)**: Separate backup, publication, and rollback phases; preserve recovery files and cleanly abort on write failures.
- **fix(zstd)**: Use structural frame decoding on rewrite paths and reject corrupt or torn log frames.
- **fix(startup)**: Normalize snapshot headers, preserve active sessions during startup scan, and reconcile cleanly.
- **test**: Expand tests covering traversal, junctions, corruption, rollback, and concurrency.

## 0.4.11 — 2026-09-14

- **chore(client)**: Drop obsolete `@deepseek-ai/dsh-client-runtime` reference from `dsh.client.inject` manifest (#12).

## 0.4.10 — 2026-09-13

- **fix(move)**: Rebind live JSONL writer's header path during cross-workspace moves to prevent `ENOENT` on subsequent writes (#8).

## 0.4.9 — 2026-09-12

- **fix(ui)**: Handle Escape key at window level so manager panel and confirmation dialogs close reliably regardless of focus position (#7).
- **fix(ui)**: Remove backdrop click-to-dismiss behavior and dim backdrops to prevent accidental dismissal and page dimming.
- **fix(ui)**: Blur trigger button on Escape close to remove lingering focus rings, and eliminate Enter key race conditions.

## 0.4.7 — 2026-09-10

- **fix(disk scan)**: Include `session.v3.jsonl.zstd` in artifact scanner filenames to detect generation v3 sessions from DSH 0.1.5-rc.1.

## 0.4.6 — 2026-09-05

- **fix(persistence)**: Read all concatenated Zstandard frames in session artifacts to prevent event history truncation.
- **fix(move)**: Synchronize live session state, persistence coordinator, registry indexes, and workspace accounting during move operations.
- **fix(preset migration)**: Fall back to ID-based artifact scan when persistence locate returns stale paths, and mirror migrations into live session projections.
- **recovery**: Add `scripts/heal-v2-sessions.ps1` helper for DSH 0.1.1-rc.2 v2/v0 header anomalies.

## 0.4.5 — 2026-09-05

- **fix(move)**: Keep live agent and session instance in place during cross-workspace moves to preserve UI responsiveness without full re-initialization.
- **fix(preset migration)**: Handle persistence backends gracefully without strict preconditions on `readRaw`/`list`.

## 0.4.4 — 2026-09-03

- **docs**: Standardize terminology from "conversation" to "session" across documentation and package manifests.

## 0.4.3 — 2026-09-03

- **docs**: Add Awesome DSH Plugin badge and registry listing references.

## 0.4.2 — 2026-09-03

- **feat(theme)**: Follow DSH dark/light theme automatically via `data-sm-theme` attribute and scoped CSS variables.

## 0.4.1 — 2026-08-28

- **fix(ui)**: Improve hover contrast and styling on title-bar delete button.

## 0.4.0 — 2026-08-28

- **feat(preset migration)**: Add per-session preset migration action in Session Manager.
- **fix(lifecycle)**: Retire stale live agents and persistence owners prior to move or migration.
- **fix(move)**: Refresh session and workspace state immediately after moving.

## 0.3.0 — 2026-08-27

- **feat(preset migration)**: Introduce preset migration for sessions with renamed or missing Agent presets.
- **feat(move)**: Add cross-workspace move handling and client-side refreshes.

## 0.2.1 — 2026-08-26

- **fix(move)**: Move session artifact, stored working directory, and workspace accounting together while preserving history, title, and metadata.
- **feat(workspaces API)**: Add workspace projection endpoint for move UI.

## 0.2.0 — 2026-08-16

- **feat(move)**: Initial move-to-workspace UI and host endpoints (superseded by 0.2.1).

## 0.1.2 — 2026-08-16

- **docs**: Synchronize package metadata and documentation for initial release.

## 0.1.1 — 2026-08-16

- **fix(panel)**: Hide transient blank-session placeholders from Session Manager panel.
- **test**: Add host API smoke test and CI package verification.

## 0.1.0 — 2026-08-16

- **feat**: Initial release with session deletion, confirmation dialogs, archive management, and Session Manager panel.
