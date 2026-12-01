/**
 * API 鉴权契约测试（issue #43，2026-11-23 重写）。
 *
 * 历史：旧实现自己在插件里调 `connection.admit(req)` 做鉴权。
 * DSH 2026-11-23 升级后 Cordis 收紧注入校验，`admit` 内部读
 * `ctx['connection.authentication']` 触发
 * `cannot get property "connection.authentication" without inject`，
 * 导致所有请求 403，删除功能完全不可用。
 *
 * 现实现改为使用 DSH webServer 的官方路由契约：
 *   - 注册路由时声明 `auth: "required"`（缺省即 required）
 *   - 由宿主完成 Host/Origin/Peer 校验，未通过直接 503/401/403，
 *     **不会调用 handler**
 *   - 通过后 handler 收到已认证的 `peer`
 *
 * 因此本文件验证的是"插件正确使用官方契约"这件事，而不是重复实现鉴权。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mountPlugin } from "./helpers/plugin-harness.mjs";

function createBaseContext(overrides = {}) {
  let deletedId = null;
  let movedId = null;
  let batchRan = false;

  const base = {
    sessions: { get: () => undefined, list: () => [] },
    agents: { get: () => undefined },
    workspaceRegistry: {
      list: () => [{ id: "ws-1", path: "/tmp/ws1", record: { sessionIds: ["s-1"] }, sessionIds: ["s-1"] }],
      requireState: () => ({ archivedSessionIds: [] }),
      setState: async () => {},
      enqueueOperation: async (op) => op(),
      headers: new Map(),
      sessionPaths: new Map(),
      invalidate() {},
    },
    sessionPersistence: {
      list: async () => [],
      open: async () => ({}),
      stat: async () => undefined,
    },
    agentPresets: { list: async () => [] },
    logger: { warn() {}, info() {}, debug() {}, error() {} },
    ...overrides,
  };
  return {
    ctx: base,
    get deletedId() { return deletedId; },
    get movedId() { return movedId; },
    get batchRan() { return batchRan; },
  };
}

// ---------------------------------------------------------------------------
// 1. 路由必须声明 auth: required —— 这是唯一的安全边界
// ---------------------------------------------------------------------------

test("issue #43: the API route declares auth: 'required'", () => {
  const { ctx } = createBaseContext();
  const plugin = mountPlugin(ctx);
  assert.equal(plugin.authRule, "required",
    "API 路由必须声明 auth: required；否则宿主不会做鉴权");
});

test("issue #43: an anonymous request never reaches the handler", async () => {
  const { ctx } = createBaseContext();
  const plugin = mountPlugin(ctx);
  // 宿主在 required 且无 peer 时直接拒绝，handler 不被调用
  const res = await plugin.request("/workspaces", null, "GET", undefined, {}, { anonymous: true });
  assert.equal(res.rejectedByHost, true, "无身份的请求必须被宿主拦在 handler 之外");
  assert.equal(res.status, 503);
});

test("issue #43: an authenticated owner request reaches business logic", async () => {
  const { ctx } = createBaseContext();
  const plugin = mountPlugin(ctx);
  const res = await plugin.request("/workspaces", null, "GET", undefined, {}, {});
  assert.equal(res.rejectedByHost, false);
  assert.equal(res.status, 200);
  assert.equal(res.data.ok, true);
});

test("issue #43: a request with an explicit owner peer is admitted", async () => {
  const { ctx } = createBaseContext();
  const plugin = mountPlugin(ctx);
  const res = await plugin.request("/workspaces", null, "GET", undefined, {}, {
    peer: { principal: { kind: "owner" } },
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.ok, true);
});

// ---------------------------------------------------------------------------
// 2. 鉴权必须先于业务逻辑 —— 被拒的请求不能产生任何副作用
// ---------------------------------------------------------------------------

test("issue #43: a request refused by the host performs no mutation", async () => {
  const { ctx } = createBaseContext();
  const plugin = mountPlugin(ctx);
  const res = await plugin.request("/delete", { sessionId: "s-1" }, "POST", undefined, {}, { anonymous: true });
  assert.equal(res.rejectedByHost, true);
  assert.equal(res.status, 503);
  // handler 没跑，data 自然是 undefined（证明业务逻辑没执行）
  assert.equal(res.data, undefined);
});

test("issue #43: a refused batch request runs nothing", async () => {
  const { ctx } = createBaseContext();
  const plugin = mountPlugin(ctx);
  const res = await plugin.request("/batch", { action: "delete", sessionIds: ["s-1"] }, "POST", undefined, {}, { anonymous: true });
  assert.equal(res.rejectedByHost, true);
  assert.equal(res.status, 503);
  assert.equal(res.data, undefined);
});

// ---------------------------------------------------------------------------
// 3. 插件不再依赖 connection / admit（回归防护）
// ---------------------------------------------------------------------------

test("issue #43: the plugin no longer injects the connection service", async () => {
  const mod = await import("../lib/index.js");
  const inject = mod.inject ?? [];
  assert.equal(inject.includes("connection"), false,
    "插件不应再 inject connection：鉴权已交给 webServer 路由契约");
  assert.equal(inject.includes("connection.authentication"), false,
    "更不能 inject connection.authentication —— 那是 DSH 内部服务名");
  assert.ok(inject.includes("webServer"), "webServer 仍是必需的");
});

test("issue #43: mounting succeeds without any connection service", () => {
  // 旧实现缺少 connection 时会 503；新实现根本不看它
  const { ctx } = createBaseContext();
  assert.equal(ctx.connection, undefined);
  const plugin = mountPlugin(ctx);   // 不应抛错
  assert.equal(plugin.authRule, "required");
});

// ---------------------------------------------------------------------------
// 4. 宿主拒绝时连请求体都不该读 —— 用不合法 JSON 证明
// ---------------------------------------------------------------------------

test("issue #43: rejection happens before body parsing", async () => {
  const { ctx } = createBaseContext();
  const plugin = mountPlugin(ctx);
  // 故意给非法 JSON：若 handler 被调用并解析，会返回 400 而非 503
  const res = await plugin.request("/delete", undefined, "POST", "{ not json", {}, { anonymous: true });
  assert.equal(res.rejectedByHost, true);
  assert.equal(res.status, 503, "宿主必须在解析请求体之前拒绝");
});

// ---------------------------------------------------------------------------
// 5. 各端点都受同一道 auth 保护
// ---------------------------------------------------------------------------

test("issue #43: every endpoint sits behind the same auth rule", async () => {
  const { ctx } = createBaseContext();
  const plugin = mountPlugin(ctx);
  const endpoints = [
    { path: "/workspaces", method: "GET" },
    { path: "/annotations", method: "GET" },
    { path: "/workspace-archives", method: "GET" },
    { path: "/orphan-scan", method: "GET" },
    { path: "/delete", method: "POST", body: { sessionId: "s-1" } },
    { path: "/batch", method: "POST", body: { action: "delete", sessionIds: ["s-1"] } },
    { path: "/orphan-clean", method: "POST", body: { confirm: true } },
  ];
  for (const ep of endpoints) {
    const res = await plugin.request(ep.path, ep.body, ep.method, undefined, {}, { anonymous: true });
    assert.equal(res.rejectedByHost, true, ep.path + " 必须被宿主鉴权拦住");
    assert.equal(res.status, 503, ep.path + " 应返回 503");
  }
});
