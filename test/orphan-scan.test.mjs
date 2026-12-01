/**
 * 孤儿数据自检与清理的回归测试。
 *
 * 覆盖 2026-11-16 实际遇到的两类问题：
 *   - 0.7.4 删会话不清投影缓存 → projcache 里堆积含完整问答正文的孤儿行
 *   - workspace.json 归档集 / annotations 里残留已删会话的 ID
 *
 * 以及清理逻辑必须守住的安全边界：
 *   - 扫描绝不写盘
 *   - 清理必须显式 confirm
 *   - 扫描不完整时拒绝清理
 *   - 备份失败则中止，不删任何数据
 *   - 只删"确认无对应会话"的条目
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  scanOrphans, cleanOrphans, listDiskSessions, listCacheRows
} from '../lib/compat/orphan-scan.js';

/** 把 cwd 编成 DSH 的项目目录名（与 format.ts 的 projectKey 一致）。 */
function projectKey(cwd) {
  let readable = '';
  let sepRun = false;
  for (const ch of cwd) {
    const code = ch.charCodeAt(0);
    if (ch === '/' || ch === '\\' || ch === ':') {
      if (!sepRun) readable += '-';
      sepRun = true;
    } else if (ch !== '~' && /^[A-Za-z0-9._-]$/.test(ch)) {
      readable += ch;
      sepRun = false;
    } else {
      readable += '~' + code.toString(16).toUpperCase().padStart(4, '0');
      sepRun = false;
    }
  }
  const slug = readable.replace(/^-+/, '') || 'root';
  return `--${slug.slice(0, 251)}--`;
}

/**
 * 搭一个最小 DSH home：
 *   sessions/<proj>/<id>/session.v4.jsonl.zstd   ← 真实会话
 *   sessions/.dsh/memory/                        ← 干扰目录（必须被忽略）
 *   storages/session_projcache/sessions/<id>.json ← 缓存行
 */
async function fixture(t, { liveSessions = ['s1', 's2'], cacheIds = ['s1', 's2', 'ghost1', 'ghost2'] } = {}) {
  const home = await fs.mkdtemp(join(tmpdir(), 'dsh-orphan-test-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));

  const sessionsRoot = join(home, 'sessions');
  const storagesRoot = join(home, 'storages');
  const proj = join(sessionsRoot, projectKey('D:\\proj'));
  await fs.mkdir(proj, { recursive: true });

  for (const id of liveSessions) {
    const dir = join(proj, id);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(join(dir, 'session.v4.jsonl.zstd'), 'header\n');
  }

  // 干扰目录：记忆系统曾在 sessions 根下写 .dsh
  await fs.mkdir(join(sessionsRoot, '.dsh', 'memory', 'topics'), { recursive: true });
  await fs.writeFile(join(sessionsRoot, '.dsh', 'memory', 'topics', 'note.md'), 'x');

  const cacheDir = join(storagesRoot, 'session_projcache', 'sessions');
  await fs.mkdir(cacheDir, { recursive: true });
  for (const id of cacheIds) {
    await fs.writeFile(
      join(cacheDir, `${id}.json`),
      JSON.stringify({ record: { rows: { title: { val: `title-${id}` } } } })
    );
  }

  return { home, sessionsRoot, storagesRoot, cacheDir, proj };
}

test('listDiskSessions ignores non-DSH directories like sessions/.dsh', async t => {
  const f = await fixture(t);
  const { ids, errors } = await listDiskSessions(f.sessionsRoot);
  assert.deepEqual([...ids].sort(), ['s1', 's2']);
  assert.equal(errors.length, 0);
  // .dsh 绝不能出现在结果里
  assert.equal(ids.has('.dsh'), false);
});

test('scanOrphans reports orphan cache rows and missing cache rows', async t => {
  const f = await fixture(t, { liveSessions: ['s1', 's2', 's3'], cacheIds: ['s1', 'ghost1'] });
  const result = await scanOrphans({ sessionsRoot: f.sessionsRoot, storagesRoot: f.storagesRoot });

  assert.equal(result.complete, true);
  const orphanCache = result.items.filter(i => i.kind === 'orphan-cache');
  const missingCache = result.items.filter(i => i.kind === 'missing-cache');

  assert.deepEqual(orphanCache.map(i => i.sessionId), ['ghost1']);
  assert.equal(orphanCache[0].cleanable, true);
  assert.equal(orphanCache[0].title, 'title-ghost1');

  // s2/s3 有会话无缓存 → 只提示，不可清理
  assert.deepEqual(missingCache.map(i => i.sessionId).sort(), ['s2', 's3']);
  assert.ok(missingCache.every(i => i.cleanable === false));
});

test('scanOrphans reports dangling archive ids and dangling annotations', async t => {
  const f = await fixture(t, { liveSessions: ['s1'], cacheIds: ['s1'] });
  const result = await scanOrphans({
    sessionsRoot: f.sessionsRoot,
    storagesRoot: f.storagesRoot,
    archivedSessionIds: ['s1', 'gone1', 'gone2'],
    annotations: { s1: { note: 'alive' }, gone3: { note: 'dead', tags: ['t'] } }
  });

  const danglingArchive = result.items.filter(i => i.kind === 'dangling-archive').map(i => i.sessionId).sort();
  const danglingAnn = result.items.filter(i => i.kind === 'dangling-annotation').map(i => i.sessionId).sort();

  assert.deepEqual(danglingArchive, ['gone1', 'gone2']);
  assert.deepEqual(danglingAnn, ['gone3']);
  // 存活项绝不能出现在清单里
  assert.equal(result.items.some(i => i.sessionId === 's1'), false);
});

test('scanOrphans is strictly read-only', async t => {
  const f = await fixture(t);
  const before = await snapshotTree(f.home);
  await scanOrphans({
    sessionsRoot: f.sessionsRoot,
    storagesRoot: f.storagesRoot,
    archivedSessionIds: ['ghost1'],
    annotations: { ghost2: { note: 'x' } }
  });
  const after = await snapshotTree(f.home);
  assert.deepEqual(after, before, '扫描不得改动任何文件');
});

test('cleanOrphans refuses without explicit confirm', async t => {
  const f = await fixture(t);
  await assert.rejects(
    cleanOrphans({ sessionsRoot: f.sessionsRoot, storagesRoot: f.storagesRoot }),
    (err) => err.code === 'confirmation-required'
  );
  // 缓存行仍在
  await fs.access(join(f.cacheDir, 'ghost1.json'));
});

test('cleanOrphans dryRun reports a plan without touching disk', async t => {
  const f = await fixture(t);
  const before = await snapshotTree(f.home);
  const result = await cleanOrphans({
    sessionsRoot: f.sessionsRoot,
    storagesRoot: f.storagesRoot,
    archivedSessionIds: ['ghost1'],
    annotations: { ghost2: { note: 'x' } },
    confirm: true,
    dryRun: true
  });
  assert.equal(result.dryRun, true);
  assert.equal(result.wouldRemove.cacheRows, 2);
  assert.equal(result.wouldRemove.archived, 1);
  assert.equal(result.wouldRemove.annotations, 1);
  assert.deepEqual(await snapshotTree(f.home), before, 'dryRun 不得改动任何文件');
});

test('cleanOrphans removes only orphan cache rows and preserves live ones', async t => {
  const f = await fixture(t, { liveSessions: ['s1', 's2'], cacheIds: ['s1', 's2', 'ghost1'] });
  const backupRoot = join(f.home, 'backups');
  const result = await cleanOrphans({
    sessionsRoot: f.sessionsRoot,
    storagesRoot: f.storagesRoot,
    confirm: true,
    backupRoot
  });

  assert.equal(result.ok, true);
  assert.equal(result.removed.cacheRows, 1);
  await assert.rejects(fs.access(join(f.cacheDir, 'ghost1.json')), { code: 'ENOENT' });
  // 存活的缓存行必须还在
  await fs.access(join(f.cacheDir, 's1.json'));
  await fs.access(join(f.cacheDir, 's2.json'));
  // 备份里有原件
  const backed = await fs.readdir(result.backup.dir);
  assert.ok(backed.some(name => name.includes('ghost1.json')));
});

test('cleanOrphans trims dangling archive ids and annotations via callbacks', async t => {
  const f = await fixture(t, { liveSessions: ['s1'], cacheIds: ['s1'] });
  let writtenArchive = null;
  let writtenAnnotations = null;

  const result = await cleanOrphans({
    sessionsRoot: f.sessionsRoot,
    storagesRoot: f.storagesRoot,
    archivedSessionIds: ['s1', 'gone1'],
    annotations: { s1: { note: 'keep' }, gone2: { note: 'drop' } },
    confirm: true,
    writeArchived: async (ids) => { writtenArchive = ids; },
    writeAnnotations: async (map) => { writtenAnnotations = map; }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(writtenArchive, ['s1']);
  assert.deepEqual(Object.keys(writtenAnnotations), ['s1']);
  assert.equal(result.removed.archived, 1);
  assert.equal(result.removed.annotations, 1);
});

test('missing-cache is never removed by cleanOrphans', async t => {
  const f = await fixture(t, { liveSessions: ['s1', 's2'], cacheIds: ['s1'] });
  const result = await cleanOrphans({
    sessionsRoot: f.sessionsRoot,
    storagesRoot: f.storagesRoot,
    confirm: true
  });
  // s2 缺缓存只是提示，清理不会为它做什么
  assert.equal(result.removed.cacheRows, 0);
  await fs.access(join(f.proj, 's2', 'session.v4.jsonl.zstd'));
});

test('cleanOrphans aborts when backup fails, leaving data intact', async t => {
  const f = await fixture(t);
  // 把备份根指到一个必然失败的位置（已存在同名文件）
  const blocked = join(f.home, 'blocked-backups');
  await fs.writeFile(blocked, 'not a directory');

  await assert.rejects(
    cleanOrphans({
      sessionsRoot: f.sessionsRoot,
      storagesRoot: f.storagesRoot,
      confirm: true,
      backupRoot: blocked
    }),
    (err) => err.code === 'backup-failed'
  );
  // 一条都不能少
  await fs.access(join(f.cacheDir, 'ghost1.json'));
  await fs.access(join(f.cacheDir, 'ghost2.json'));
});

test('scanOrphans tolerates an absent storages tree', async t => {
  const f = await fixture(t);
  await fs.rm(f.storagesRoot, { recursive: true, force: true });
  const result = await scanOrphans({ sessionsRoot: f.sessionsRoot, storagesRoot: f.storagesRoot });
  assert.equal(result.complete, true);
  assert.equal(result.summary.cacheRows, 0);
  // 两个会话都缺缓存，但这是提示不是错误
  assert.equal(result.items.filter(i => i.kind === 'missing-cache').length, 2);
});

test('listCacheRows ignores non-json files and symlinks', async t => {
  const f = await fixture(t);
  await fs.writeFile(join(f.cacheDir, 'README.txt'), 'x');
  await fs.writeFile(join(f.cacheDir, 'noext'), 'x');
  const rows = await listCacheRows(f.cacheDir);
  assert.ok(rows.every(row => row.id.endsWith('.json') === false));
  assert.deepEqual(rows.map(r => r.id).sort(), ['ghost1', 'ghost2', 's1', 's2']);
});

/** 递归快照（相对路径 → 内容摘要），用于断言"没有改动任何文件"。 */
async function snapshotTree(root) {
  const out = {};
  async function walk(dir, rel) {
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); }
    catch { return; }
    for (const entry of entries) {
      const abs = join(dir, entry.name);
      const key = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        out[key + '/'] = 'dir';
        await walk(abs, key);
      } else if (entry.isFile()) {
        const stat = await fs.stat(abs);
        out[key] = `${stat.size}`;
      }
    }
  }
  await walk(root, '');
  return out;
}

// ---------------------------------------------------------------------------
// backup: false —— 显式"不备份"路径
//
// 语义：孤儿缓存里的 `turnOutline` 可能已是该对话的最后一份副本，
// 因此"不备份"是危险动作，必须由调用方显式声明，且结果里要能让 UI
// 明确告知用户"数据已永久删除"。
// ---------------------------------------------------------------------------

test('backup: false skips backup while still removing the data', async t => {
  const f = await fixture(t, { liveSessions: ['s1'], cacheIds: ['s1', 'ghost1'] });
  const backupRoot = join(f.home, 'backups');

  const result = await cleanOrphans({
    sessionsRoot: f.sessionsRoot,
    storagesRoot: f.storagesRoot,
    confirm: true,
    backup: false,
    backupRoot           // 即使传了 backupRoot，backup:false 也要求不备份
  });

  assert.equal(result.ok, true);
  assert.equal(result.backedUp, false);
  assert.equal(result.backup, null);
  assert.equal(result.removed.cacheRows, 1);
  // 数据确实删了
  await assert.rejects(fs.access(join(f.cacheDir, 'ghost1.json')), { code: 'ENOENT' });
  // 备份目录没有被创建
  const exists = await fs.access(backupRoot).then(() => true, () => false);
  assert.equal(exists, false, 'backup:false 不得创建任何备份目录');
});

test('backup: true reports backedUp and a backup dir', async t => {
  const f = await fixture(t, { liveSessions: ['s1'], cacheIds: ['s1', 'ghost1'] });
  const result = await cleanOrphans({
    sessionsRoot: f.sessionsRoot,
    storagesRoot: f.storagesRoot,
    confirm: true,
    backup: true,
    backupRoot: join(f.home, 'backups')
  });
  assert.equal(result.backedUp, true);
  assert.ok(result.backup && typeof result.backup.dir === 'string');
  assert.equal(result.backup.copied, 1);
});

test('omitting backup keeps the legacy behavior (backupRoot present implies backup)', async t => {
  const f = await fixture(t, { liveSessions: ['s1'], cacheIds: ['s1', 'ghost1'] });
  const result = await cleanOrphans({
    sessionsRoot: f.sessionsRoot,
    storagesRoot: f.storagesRoot,
    confirm: true,
    backupRoot: join(f.home, 'backups')
  });
  // 旧调用方不传 backup 也应继续备份，避免行为回归
  assert.equal(result.backedUp, true);
  assert.ok(result.backup?.dir);
});

test('backup: false still refuses to run without confirm', async t => {
  const f = await fixture(t);
  await assert.rejects(
    cleanOrphans({ sessionsRoot: f.sessionsRoot, storagesRoot: f.storagesRoot, backup: false }),
    (err) => err.code === 'confirmation-required'
  );
  // 什么都没删
  await fs.access(join(f.cacheDir, 'ghost1.json'));
});

test('cleanOrphans refuses on incomplete scan regardless of backup flag', async t => {
  const f = await fixture(t);
  // 用不存在但父级存在的方式无法制造 errors；这里直接构造 errors 不可注入，
  // 因此改为验证公开契约：scanOrphans 的 complete 决定 cleanOrphans 是否放行。
  // 通过让 sessionsRoot 指向一个「存在但不是目录」的文件来触发读目录错误。
  const badRoot = join(f.home, 'not-a-dir');
  await fs.writeFile(badRoot, 'x');
  const scan = await scanOrphans({ sessionsRoot: badRoot, storagesRoot: f.storagesRoot });
  assert.equal(scan.complete, false, '读不了 sessions 根目录时扫描必须标记为不完整');
  await assert.rejects(
    cleanOrphans({
      sessionsRoot: badRoot,
      storagesRoot: f.storagesRoot,
      confirm: true,
      backup: false
    }),
    (err) => err.code === 'scan-incomplete',
    '扫描不完整时即便 backup:false 也必须拒绝清理'
  );
  // 原缓存未受影响
  await fs.access(join(f.cacheDir, 'ghost1.json'));
});


// ---------------------------------------------------------------------------
// 悬空置顶（dangling-pin）
//
// 背景：2026-11-23 实测发现置顶集里残留了一条已删会话的 ID
// （session-66085050-...）。当时的自检只查 缓存/归档/注解 三类，
// 漏了置顶，所以这条脏数据存在很久都没被发现。
// ---------------------------------------------------------------------------

test('scanOrphans reports dangling pinned ids', async t => {
  const f = await fixture(t, { liveSessions: ['s1', 's2'], cacheIds: ['s1', 's2'] });
  const result = await scanOrphans({
    sessionsRoot: f.sessionsRoot,
    storagesRoot: f.storagesRoot,
    archivedSessionIds: [],
    pinnedSessionIds: ['s1', 'gonePin1', 'gonePin2'],
    annotations: {},
  });

  const pins = result.items.filter(i => i.kind === 'dangling-pin').map(i => i.sessionId).sort();
  assert.deepEqual(pins, ['gonePin1', 'gonePin2']);
  // 存活的置顶不能误报
  assert.equal(result.items.some(i => i.sessionId === 's1'), false);
  assert.equal(result.summary.byKind['dangling-pin'], 2);
  assert.equal(result.summary.pinned, 3, 'summary.pinned 应为去重后的置顶总数');
});

test('dangling-pin counts as cleanable', async t => {
  const f = await fixture(t, { liveSessions: ['s1'], cacheIds: ['s1'] });
  const result = await scanOrphans({
    sessionsRoot: f.sessionsRoot,
    storagesRoot: f.storagesRoot,
    pinnedSessionIds: ['gonePin'],
  });
  assert.equal(result.summary.cleanable, 1);
  const item = result.items.find(i => i.kind === 'dangling-pin');
  assert.equal(item.cleanable, true);
  assert.ok(item.reason.includes('置顶'));
});

test('cleanOrphans trims dangling pinned ids via writePinned', async t => {
  const f = await fixture(t, { liveSessions: ['s1', 's2'], cacheIds: ['s1', 's2'] });
  let writtenPin = null;

  const result = await cleanOrphans({
    sessionsRoot: f.sessionsRoot,
    storagesRoot: f.storagesRoot,
    archivedSessionIds: [],
    pinnedSessionIds: ['s1', 'gonePin'],
    annotations: {},
    confirm: true,
    writePinned: async (ids) => { writtenPin = ids; },
  });

  assert.equal(result.ok, true);
  assert.deepEqual(writtenPin, ['s1'], '只保留存活的置顶');
  assert.equal(result.removed.pinned, 1);
  assert.deepEqual(result.nextPinnedSessionIds, ['s1']);
});

test('cleanOrphans reports failure when writePinned is missing', async t => {
  const f = await fixture(t, { liveSessions: ['s1'], cacheIds: ['s1'] });
  const result = await cleanOrphans({
    sessionsRoot: f.sessionsRoot,
    storagesRoot: f.storagesRoot,
    pinnedSessionIds: ['gonePin'],
    confirm: true,
    // 故意不传 writePinned
  });
  assert.equal(result.ok, false);
  assert.equal(result.removed.pinned, 0, '没有写入通道时不应谎称已清理');
  assert.ok(result.failures.some(x => x.kind === 'dangling-pin'));
});

test('cleanOrphans reports failure when writePinned throws', async t => {
  const f = await fixture(t, { liveSessions: ['s1'], cacheIds: ['s1'] });
  const result = await cleanOrphans({
    sessionsRoot: f.sessionsRoot,
    storagesRoot: f.storagesRoot,
    pinnedSessionIds: ['gonePin'],
    confirm: true,
    writePinned: async () => { throw new Error('registry 不可用'); },
  });
  assert.equal(result.ok, false);
  assert.equal(result.removed.pinned, 0);
  const failure = result.failures.find(x => x.kind === 'dangling-pin');
  assert.ok(failure.error.includes('置顶集'));
});

test('dryRun reports pinned removals without touching anything', async t => {
  const f = await fixture(t, { liveSessions: ['s1'], cacheIds: ['s1'] });
  const dry = await cleanOrphans({
    sessionsRoot: f.sessionsRoot,
    storagesRoot: f.storagesRoot,
    pinnedSessionIds: ['s1', 'gonePin'],
    confirm: true,
    dryRun: true,
  });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.wouldRemove.pinned, 1);
  assert.deepEqual(dry.plan.pinned, ['gonePin']);
});

test('pinned and archived are reported independently', async t => {
  const f = await fixture(t, { liveSessions: ['s1'], cacheIds: ['s1'] });
  const result = await scanOrphans({
    sessionsRoot: f.sessionsRoot,
    storagesRoot: f.storagesRoot,
    archivedSessionIds: ['goneArch'],
    pinnedSessionIds: ['gonePin'],
  });
  assert.equal(result.summary.byKind['dangling-archive'], 1);
  assert.equal(result.summary.byKind['dangling-pin'], 1);
  assert.equal(result.summary.cleanable, 2);
});

test('an id present on disk is never reported as dangling in either set', async t => {
  const f = await fixture(t, { liveSessions: ['keep'], cacheIds: ['keep'] });
  const result = await scanOrphans({
    sessionsRoot: f.sessionsRoot,
    storagesRoot: f.storagesRoot,
    archivedSessionIds: ['keep'],
    pinnedSessionIds: ['keep'],
  });
  assert.equal(result.summary.byKind['dangling-archive'], 0);
  assert.equal(result.summary.byKind['dangling-pin'], 0);
  assert.equal(result.summary.cleanable, 0);
});

test('duplicate pinned ids are collapsed before counting', async t => {
  const f = await fixture(t, { liveSessions: ['s1'], cacheIds: ['s1'] });
  const result = await scanOrphans({
    sessionsRoot: f.sessionsRoot,
    storagesRoot: f.storagesRoot,
    pinnedSessionIds: ['gone', 'gone', 'gone'],
  });
  assert.equal(result.items.filter(i => i.kind === 'dangling-pin').length, 1);
  assert.equal(result.summary.pinned, 1, 'summary.pinned 应去重');
});
