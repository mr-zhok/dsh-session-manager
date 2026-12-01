/**
 * 包名一致性防回归。
 *
 * 2026-11-16 踩过的坑：把包名从 `dsh-session-manager` 改成
 * `@zhang/dsh-session-manager`，但漏改了 `lib/client.js` 里
 * `window.__ModuleLoader__.load({ id })`。
 *
 * DSH 的客户端模块系统（`dsh-client-modules` 的 `stripClientSuffix`）
 * 会把 graph row 归一化到**裸包名**，用它去匹配 bundle 注册的 id。
 * 两边的 id 对不上时，模块被静默丢弃——宿主半边照常运行，但整个
 * 客户端 UI（标题栏操作、侧栏入口）凭空消失，且没有任何报错。
 *
 * 这个测试把"四处包名必须一致"钉死：
 *   1. package.json 的 name
 *   2. lib/index.js 的 `export const name`（Cordis 插件名）
 *   3. cordis.patch.yml 里 insert 的 name
 *   4. lib/client.js 的 `__ModuleLoader__.load({ id })`
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');

test('package name is consistent across manifest, host entry, patch and client loader', () => {
  const pkg = JSON.parse(read('package.json'));
  const pkgName = pkg.name;
  assert.equal(typeof pkgName, 'string');
  assert.ok(pkgName.length > 0);

  // 2. Host 半边的 Cordis 插件名
  const hostName = read('lib/index.js').match(/^export const name = ["']([^"']+)["']/m)?.[1];
  assert.equal(hostName, pkgName, 'lib/index.js 的 export const name 必须与 package.json 的 name 一致');

  // 3. bundle patch 里插入行的 name
  const patch = read('cordis.patch.yml');
  const patchName = patch.match(/^\s*name:\s*['"]?([^'"\s]+)['"]?\s*$/m)?.[1];
  assert.equal(patchName, pkgName, 'cordis.patch.yml 的 name 必须与 package.json 的 name 一致');

  // 4. Client 半边的模块注册 id —— 漏改这一处会让整个 UI 静默消失
  const clientId = read('lib/client.js')
    .match(/__ModuleLoader__\.load\(\{\s*\r?\n\s*id:\s*["']([^"']+)["']/)?.[1];
  assert.equal(
    clientId, pkgName,
    'lib/client.js 的 __ModuleLoader__.load({ id }) 必须与 package.json 的 name 一致；' +
    '否则客户端模块会被静默丢弃（宿主正常但 UI 全部消失）'
  );
});

test('scoped package keeps a resolvable dsh.client declaration', () => {
  const pkg = JSON.parse(read('package.json'));
  // DSH 用 dsh.client 决定客户端半边的加载方式；scope 包名不影响它，但字段不能缺
  assert.equal(typeof pkg.dsh, 'object');
  assert.equal(typeof pkg.dsh.client, 'object');
  assert.equal(pkg.dsh.client.platform, 'web');
  assert.ok(Array.isArray(pkg.dsh.client.inject));
  assert.equal(typeof pkg.dsh.bundle?.patch, 'string');
});

test('exports expose the client subpath the module graph resolver expects', () => {
  const pkg = JSON.parse(read('package.json'));
  // stripClientSuffix 依赖 <pkg>/client 这个子路径存在
  assert.equal(pkg.exports['./client'], './lib/client.js');
  assert.equal(pkg.exports['.'], './lib/index.js');
});
