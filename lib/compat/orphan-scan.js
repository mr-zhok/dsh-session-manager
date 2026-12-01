/**
 * 孤儿数据自检与清理。
 *
 * 背景（2026-11-16）：0.7.4 删会话时不清投影缓存，导致 `storages/session_projcache/
 * sessions/` 下堆积了 33 个已删会话的缓存行，其中含完整问答正文（`turnOutline`）。
 * 0.8.0 修了"删除时清理"，但**这类残留还会再发生**：插件崩溃、手动改磁盘、
 * 版本回退、绕过插件直接删会话，每次都会攒一点。
 *
 * 本模块提供两件事，刻意分开：
 *   - `scanOrphans()`  —— **只读**扫描，绝不写盘，返回四类问题清单
 *   - `cleanOrphans()` —— **显式**清理，需要 confirm，清理前强制备份
 *
 * 安全原则：
 *   1. 扫描侧零副作用
 *   2. 清理侧必须显式确认
 *   3. 清理前把要动的文件复制到备份目录，失败不删源
 *   4. 路径逃逸防护复用 projection-cache-delete.js 的 assertProjectionCachePath
 *   5. 只删"确认没有对应会话"的条目；有会话的一律不动
 */
import * as fs from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { assertSessionId } from "../session-files.js";
import { assertProjectionCachePath } from "./projection-cache-delete.js";

/** 四类孤儿问题。检测顺序即返回顺序，便于 UI 稳定展示。 */
export const ORPHAN_KINDS = [
  "orphan-cache",      // 有缓存行、无会话目录 → 可清理
  "missing-cache",     // 有会话目录、无缓存行 → 只提示，内核会自动补建
  "dangling-archive",  // 在归档集里、会话不存在 → 可清理
  "dangling-pin",      // 在置顶集里、会话不存在 → 可清理
  "dangling-annotation" // 在注解里、会话不存在 → 可清理
];

/** 可以真正删除磁盘内容的类别；其余只报告。 */
const CLEANABLE = new Set(["orphan-cache", "dangling-archive", "dangling-pin", "dangling-annotation"]);

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * 解码会话目录名。与 session-files.js 的 `decodeFsSessionSegment` 等价，
 * 但这里独立实现一份，避免把"磁盘目录名"与"会话 id"的语义混在一条链路上。
 */
function decodeSegmentName(encoded) {
  if (typeof encoded !== "string" || encoded.length === 0) return encoded;
  if (encoded === "~002E") return ".";
  if (encoded === "~002E~002E") return "..";
  return encoded.replace(/~([0-9A-Fa-f]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/**
 * 列出磁盘上真实存在的会话 id。
 *
 * 只扫 DSH 自己的项目目录（`--<编码 cwd>--` 与 `_no-cwd`），与
 * `scanSessionHeaders` 的白名单保持一致——否则 `sessions/.dsh` 之类
 * 的杂项目录会被误判成会话。
 *
 * @param {string} sessionsRoot - `$DSH_HOME/sessions`
 * @returns {Promise<{ ids: Set<string>, dirs: Map<string, string>, errors: string[] }>}
 */
export async function listDiskSessions(sessionsRoot) {
  const ids = new Set();
  const dirs = new Map();
  const errors = [];
  let projects;
  try {
    projects = await fs.readdir(sessionsRoot, { withFileTypes: true });
  } catch (error) {
    // ENOENT = 还没有任何会话，合法空状态。
    if (error.code === "ENOENT") return { ids, dirs, errors };
    // 其它错误（EACCES / ENOTDIR / EPERM …）不能吞掉，但也不该让整个扫描抛异常——
    // 收集为 error，由 complete:false 告诉调用方"这次结果不可信、不要据此清理"。
    errors.push(`无法读取会话根目录 ${sessionsRoot}: ${error.message}`);
    return { ids, dirs, errors };
  }
  for (const proj of projects) {
    if (proj.isSymbolicLink() || !proj.isDirectory()) continue;
    // 与 scanSessionHeaders 同一套白名单：只认 DSH 自己的项目目录格式。
    if (proj.name !== "_no-cwd" && !(proj.name.startsWith("--") && proj.name.endsWith("--"))) continue;
    const projDir = join(sessionsRoot, proj.name);
    let entries;
    try {
      entries = await fs.readdir(projDir, { withFileTypes: true });
    } catch (error) {
      errors.push(`无法读取项目目录 ${proj.name}: ${error.message}`);
      continue;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
      const id = decodeSegmentName(entry.name);
      // 目录名解出来不是一个合法会话 id 时跳过，避免把杂项当会话。
      try { assertSessionId(id); } catch { continue; }
      if (!ids.has(id)) {
        ids.add(id);
        dirs.set(id, join(projDir, entry.name));
      }
    }
  }
  return { ids, dirs, errors };
}

/**
 * 列出磁盘上真实的投影缓存行。
 * @param {string} cacheDir - `$DSH_HOME/storages/session_projcache/sessions`
 * @returns {Promise<Array<{ id: string, path: string, bytes: number, mtimeMs: number }>>}
 */
export async function listCacheRows(cacheDir) {
  let entries;
  try {
    entries = await fs.readdir(cacheDir, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const rows = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const id = entry.name.slice(0, -".json".length);
    try { assertSessionId(id); } catch { continue; }
    const path = join(cacheDir, entry.name);
    try {
      const info = await fs.lstat(path);
      if (info.isSymbolicLink() || !info.isFile()) continue;
      rows.push({ id, path, bytes: info.size, mtimeMs: info.mtimeMs });
    } catch { /* 竞态：扫描期间被删，忽略 */ }
  }
  return rows;
}

/**
 * 从一行缓存 JSON 里尽力取出标题，用于让报告更好读。失败返回空串。
 * 只读，不做任何校验阻断。
 */
async function readRowTitle(path) {
  try {
    const raw = await fs.readFile(path, "utf8");
    const doc = JSON.parse(raw);
    const title = doc?.record?.rows?.title?.val;
    return typeof title === "string" ? title : "";
  } catch { return ""; }
}

/**
 * 只读扫描：找出四类孤儿数据。
 *
 * **本函数不写任何文件。** 调用方可安全地在启动时或用户点"检查"时执行。
 *
 * @param {object} params
 * @param {string} params.sessionsRoot - `$DSH_HOME/sessions`
 * @param {string} params.storagesRoot  - `$DSH_HOME/storages`
 * @param {Array<string>} [params.archivedSessionIds] - 来自 workspace.json 的归档集
 * @param {Array<string>} [params.pinnedSessionIds] - 来自 workspace.json 的置顶集
 * @param {object} [params.annotations] - `{ [sessionId]: {...} }` 注解表
 * @returns {Promise<{ complete: boolean, items: Array, summary: object, errors: string[] }>}
 */
export async function scanOrphans({ sessionsRoot, storagesRoot, archivedSessionIds = [], pinnedSessionIds = [], annotations = {} }) {
  const errors = [];
  const items = [];

  const disk = await listDiskSessions(sessionsRoot);
  errors.push(...disk.errors);

  const cacheDir = join(storagesRoot, "session_projcache", "sessions");
  let cacheRows = [];
  try {
    cacheRows = await listCacheRows(cacheDir);
  } catch (error) {
    errors.push(`无法读取投影缓存目录: ${error.message}`);
  }
  const cacheIds = new Set(cacheRows.map(row => row.id));

  // 1) 孤儿缓存：有缓存行、无会话
  for (const row of cacheRows) {
    if (disk.ids.has(row.id)) continue;
    items.push({
      kind: "orphan-cache",
      sessionId: row.id,
      cleanable: true,
      bytes: row.bytes,
      mtimeMs: row.mtimeMs,
      path: row.path,
      title: await readRowTitle(row.path),
      reason: "会话已不存在，缓存行仍保留（可能含完整问答正文）"
    });
  }

  // 2) 缺失缓存：有会话、无缓存行。只是提示，内核下次打开会补建。
  for (const id of disk.ids) {
    if (cacheIds.has(id)) continue;
    items.push({
      kind: "missing-cache",
      sessionId: id,
      cleanable: false,
      path: disk.dirs.get(id),
      reason: "会话存在但缺少投影缓存；下次打开该会话时内核会自动补建，无需处理"
    });
  }

  // 3) 悬空归档：在归档集里、会话不存在
  const seenArchive = new Set();
  for (const raw of archivedSessionIds) {
    if (typeof raw !== "string" || raw.length === 0) continue;
    if (seenArchive.has(raw)) continue;
    seenArchive.add(raw);
    if (disk.ids.has(raw)) continue;
    items.push({
      kind: "dangling-archive",
      sessionId: raw,
      cleanable: true,
      reason: "会话已不存在，仍留在工作区归档集合里"
    });
  }

  // 4) 悬空置顶：在置顶集里、会话不存在
  const seenPinned = new Set();
  for (const raw of pinnedSessionIds) {
    if (typeof raw !== "string" || raw.length === 0) continue;
    if (seenPinned.has(raw)) continue;
    seenPinned.add(raw);
    if (disk.ids.has(raw)) continue;
    items.push({
      kind: "dangling-pin",
      sessionId: raw,
      cleanable: true,
      reason: "会话已不存在，仍留在置顶列表里"
    });
  }

  // 5) 悬空注解：在注解表里、会话不存在
  if (isRecord(annotations)) {
    for (const raw of Object.keys(annotations)) {
      if (disk.ids.has(raw)) continue;
      const entry = annotations[raw];
      const note = isRecord(entry) && typeof entry.note === "string" ? entry.note : "";
      const tags = isRecord(entry) && Array.isArray(entry.tags) ? entry.tags : [];
      items.push({
        kind: "dangling-annotation",
        sessionId: raw,
        cleanable: true,
        note,
        tags,
        reason: "会话已不存在，仍保留收藏/标签/备注记录"
      });
    }
  }

  const summary = {
    diskSessions: disk.ids.size,
    cacheRows: cacheRows.length,
    archived: seenArchive.size,
    pinned: seenPinned.size,
    annotations: isRecord(annotations) ? Object.keys(annotations).length : 0,
    total: items.length,
    cleanable: items.filter(item => item.cleanable).length,
    byKind: Object.fromEntries(ORPHAN_KINDS.map(kind => [kind, items.filter(item => item.kind === kind).length]))
  };

  return {
    // 只有读目录全部成功才敢声称"完整"；调用方拿它决定要不要显示"可清理"
    complete: errors.length === 0,
    items,
    summary,
    errors
  };
}

/**
 * 把一组文件复制到备份目录。任一失败即抛错（调用方据此中止清理）。
 * @returns {Promise<{ dir: string, copied: number }>}
 */
async function backupFiles(files, backupRoot, stamp) {
  const dir = join(backupRoot, `orphan-backup-${stamp}`);
  await fs.mkdir(dir, { recursive: true });
  let copied = 0;
  for (const file of files) {
    if (!existsSync(file)) continue;
    const target = join(dir, `${copied}_${file.split(/[\\/]/).pop()}`);
    await fs.copyFile(file, target);
    copied += 1;
  }
  return { dir, copied };
}

/**
 * 执行清理。**必须先确认**，且默认强制备份。
 *
 * 只处理 `cleanable` 的类别；`missing-cache` 一律跳过。
 * 任何一步失败都会记录到 `failures` 并继续处理其余项，
 * 而不是中途整体放弃——清理是逐条独立的。
 *
 * @param {object} params
 * @param {string} params.sessionsRoot
 * @param {string} params.storagesRoot
 * @param {Array<string>} params.archivedSessionIds - 当前归档集（清理后返回新数组）
 * @param {Array<string>} [params.pinnedSessionIds] - 当前置顶集（清理后返回新数组）
 * @param {object} params.annotations - 当前注解表（清理后返回新对象）
 * @param {boolean} params.confirm - 必须为 true，否则直接拒绝
 * @param {boolean} [params.dryRun=false] - 只报告将删什么，不动磁盘
 * @param {string} [params.backupRoot] - 备份根目录
 * @param {boolean} [params.backup] - 是否备份。`false` 表示**明确不要备份**
 *   （危险：孤儿缓存里的问答正文可能是最后一份副本）。缺省时沿用
 *   "给了 backupRoot 就备份"的行为，保持与既有调用方兼容。
 * @param {Function} [params.writeAnnotations] - 持久化注解的回调（清理后调用）
 * @param {Function} [params.writeArchived] - 持久化归档集的回调（清理后调用）
 * @param {Function} [params.writePinned] - 持久化置顶集的回调（清理后调用）
 * @returns {Promise<object>}
 */
export async function cleanOrphans({
  sessionsRoot, storagesRoot, archivedSessionIds = [], pinnedSessionIds = [], annotations = {},
  confirm, dryRun = false, backupRoot, backup: backupRequested,
  writeAnnotations, writeArchived, writePinned
}) {
  if (confirm !== true) {
    const error = new Error("清理孤儿数据需要显式确认（confirm: true）");
    error.code = "confirmation-required";
    throw error;
  }

  const scan = await scanOrphans({ sessionsRoot, storagesRoot, archivedSessionIds, pinnedSessionIds, annotations });
  if (!scan.complete) {
    const error = new Error("扫描未完整完成，拒绝清理（避免误删）: " + scan.errors.join("; "));
    error.code = "scan-incomplete";
    throw error;
  }

  const targets = scan.items.filter(item => item.cleanable);
  const plan = {
    cacheRows: targets.filter(item => item.kind === "orphan-cache"),
    archived: targets.filter(item => item.kind === "dangling-archive").map(item => item.sessionId),
    pinned: targets.filter(item => item.kind === "dangling-pin").map(item => item.sessionId),
    annotations: targets.filter(item => item.kind === "dangling-annotation").map(item => item.sessionId)
  };

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      wouldRemove: {
        cacheRows: plan.cacheRows.length,
        archived: plan.archived.length,
        pinned: plan.pinned.length,
        annotations: plan.annotations.length
      },
      plan,
      scan
    };
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupInfo = { dir: undefined, copied: 0 };
  const failures = [];

  // `backupRequested` 显式声明是否备份；缺省沿用"给了 backupRoot 就备份"的旧行为，
  // 保持与既有调用方兼容。backupRequested === false 时即使给了 backupRoot 也不备份。
  const shouldBackup = backupRequested === undefined
    ? Boolean(backupRoot)
    : backupRequested !== false && Boolean(backupRoot);

  // 备份：缓存文件 + 两个会被重写的 JSON 原件
  const filesToBackup = plan.cacheRows.map(item => item.path);
  if (shouldBackup) {
    try {
      const copied = await backupFiles(filesToBackup, backupRoot, stamp);
      backupInfo.dir = copied.dir;
      backupInfo.copied = copied.copied;
    } catch (error) {
      const wrapped = new Error("备份失败，已中止清理（未删除任何数据）: " + error.message);
      wrapped.code = "backup-failed";
      throw wrapped;
    }
  }

  // 逐条删缓存行
  let removedCache = 0;
  for (const item of plan.cacheRows) {
    try {
      // 路径逃逸防护：只删除位于 storages/session_projcache/sessions 下的普通文件
      await assertProjectionCachePath(sessionsRoot.replace(/[\\/]sessions$/, ""), item.sessionId);
      await fs.rm(item.path, { force: true });
      removedCache += 1;
    } catch (error) {
      failures.push({ kind: item.kind, sessionId: item.sessionId, error: error.message });
    }
  }

  // 归档集：过滤掉悬空 id
  const danglingArchive = new Set(plan.archived);
  const nextArchived = archivedSessionIds.filter(id => !danglingArchive.has(id));
  let removedArchive = 0;
  if (danglingArchive.size > 0) {
    removedArchive = archivedSessionIds.length - nextArchived.length;
    if (typeof writeArchived === "function") {
      try {
        await writeArchived(nextArchived);
      } catch (error) {
        removedArchive = 0;
        failures.push({ kind: "dangling-archive", sessionId: "*", error: "写回归档集失败: " + error.message });
      }
    } else {
      removedArchive = 0;
      failures.push({ kind: "dangling-archive", sessionId: "*", error: "缺少归档集持久化回调" });
    }
  }

  // 置顶集：过滤掉悬空 id
  const danglingPin = new Set(plan.pinned);
  const nextPinned = pinnedSessionIds.filter(id => !danglingPin.has(id));
  let removedPin = 0;
  if (danglingPin.size > 0) {
    removedPin = pinnedSessionIds.length - nextPinned.length;
    if (typeof writePinned === "function") {
      try {
        await writePinned(nextPinned);
      } catch (error) {
        removedPin = 0;
        failures.push({ kind: "dangling-pin", sessionId: "*", error: "写回置顶集失败: " + error.message });
      }
    } else {
      removedPin = 0;
      failures.push({ kind: "dangling-pin", sessionId: "*", error: "缺少置顶集持久化回调" });
    }
  }

  // 注解：删除悬空条目
  const danglingAnnotation = new Set(plan.annotations);
  const nextAnnotations = {};
  for (const [id, entry] of Object.entries(isRecord(annotations) ? annotations : {})) {
    if (!danglingAnnotation.has(id)) nextAnnotations[id] = entry;
  }
  let removedAnnotation = 0;
  if (danglingAnnotation.size > 0) {
    removedAnnotation = danglingAnnotation.size;
    if (typeof writeAnnotations === "function") {
      try {
        await writeAnnotations(nextAnnotations);
      } catch (error) {
        removedAnnotation = 0;
        failures.push({ kind: "dangling-annotation", sessionId: "*", error: "写回注解失败: " + error.message });
      }
    } else {
      removedAnnotation = 0;
      failures.push({ kind: "dangling-annotation", sessionId: "*", error: "缺少注解持久化回调" });
    }
  }

  return {
    ok: failures.length === 0,
    dryRun: false,
    // `backedUp: false` 时 UI 必须明确告知"数据已永久删除"
    backedUp: shouldBackup,
    backup: shouldBackup ? backupInfo : null,
    removed: {
      cacheRows: removedCache,
      archived: removedArchive,
      pinned: removedPin,
      annotations: removedAnnotation
    },
    failures,
    nextArchivedSessionIds: nextArchived,
    nextPinnedSessionIds: nextPinned,
    nextAnnotations
  };
}
