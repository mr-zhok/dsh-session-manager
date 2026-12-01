import { Readable } from "node:stream";
import { apply } from "../../lib/index.js";

/**
 * Exercise the actual exported plugin and registered handler; no copied code.
 *
 * 2026-11-23 更新：插件不再自建鉴权（不再调 connection.admit），改用 DSH
 * webServer 的官方路由契约 —— `auth` 缺省即 "required"，由宿主完成鉴权，
 * 通过后 handler 收到第三个参数 `peer`。
 *
 * 因此这个 mock 必须模拟同一套语义：
 *   - 记住 route.auth（缺省视作 "required"）
 *   - request() 时按 opts.peer / opts.anonymous 决定传不传 peer
 *   - auth: "required" 且没有 peer 时，真实的 webServer 会直接拒绝（503），
 *     根本不会调用 handler；这里用 assert 锁住这个契约
 */
export function mountPlugin(context) {
  let handler;
  let routeAuth;
  const bootEffects = [];

  apply({
    ...context,
    webServer: {
      register(route) {
        handler = route.handler;
        // 官方语义：auth 缺省即 required
        routeAuth = route.auth ?? "required";
      },
    },
    effect(fn, label) {
      if (label === "session-manager: http api") fn();
      else bootEffects.push(fn);
    },
  });

  return {
    /** 本次注册的路由声明的鉴权规则（供测试断言）。 */
    get authRule() { return routeAuth; },

    async boot() { for (const effect of bootEffects) await effect(); },

    /**
     * 走一次删除预览并取回一次性凭据。
     *
     * 删除现在要求「先预览、再带 token 删」，因为用户确认的是预览里那份
     * 子会话范围；中间新长出来的子会话必须让删除失败（delete-preview-required）。
     * 测试照真实客户端流程走：预览拿 token，再用 token 删。
     *
     * @param {{ sessionId?: string, sessionIds?: string[] }} targets
     * @param {{ peer?: object }} [opts]
     * @returns {Promise<string>} previewToken
     */
    async previewToken(targets, opts = {}) {
      const ids = targets.sessionIds ?? (targets.sessionId ? [targets.sessionId] : []);
      const route = targets.sessionIds ? "/delete-preview?sessionIds=" + ids.map(encodeURIComponent).join(",")
        : "/delete-preview?sessionId=" + encodeURIComponent(ids[0]);
      const res = await this.request(route, undefined, "GET", undefined, {}, opts);
      const token = res.data?.result?.previewToken;
      if (typeof token !== "string" || token === "") {
        throw new Error("preview did not issue a token: " + JSON.stringify(res.data));
      }
      return token;
    },

    /**
     * 预览 + 删除，等价于真实客户端的单次删除流程。
     *
     * 预览失败时**不抛错**，而是把预览响应原样返回（带 `previewRejected: true`），
     * 因为有些用例本意就是验证「预览不通过 → 删除也必须被拒」。删不删得掉
     * 由调用方按 status 断言，辅助函数不替它下结论。
     *
     * @param {string} sessionId
     * @param {{ peer?: object }} [opts]
     */
    async deleteWithPreview(sessionId, opts = {}) {
      const route = "/delete-preview?sessionId=" + encodeURIComponent(sessionId);
      const preview = await this.request(route, undefined, "GET", undefined, {}, opts);
      const token = preview.data?.result?.previewToken;
      if (typeof token !== "string" || token === "") {
        return { ...preview, previewRejected: true };
      }
      const res = await this.request("/delete", { sessionId, previewToken: token }, "POST", undefined, {}, opts);
      return { ...res, previewRejected: false };
    },

    /**
     * 批量预览 + 批量删除，等价于真实客户端的批量删除流程。
     * 预览失败时同 {@link deleteWithPreview}，返回预览响应而不是抛错。
     * @param {string[]} sessionIds
     * @param {{ peer?: object }} [opts]
     */
    async batchDeleteWithPreview(sessionIds, opts = {}) {
      const route = "/delete-preview?sessionIds=" + sessionIds.map(encodeURIComponent).join(",");
      const preview = await this.request(route, undefined, "GET", undefined, {}, opts);
      const token = preview.data?.result?.previewToken;
      if (typeof token !== "string" || token === "") {
        return { ...preview, previewRejected: true };
      }
      const res = await this.request("/batch", { action: "delete", sessionIds, previewToken: token }, "POST", undefined, {}, opts);
      return { ...res, previewRejected: false };
    },

    /**
     * 发一个请求。
     * @param {string} path
     * @param {unknown} body
     * @param {string} method
     * @param {string|undefined} raw
     * @param {object} headers
     * @param {{ peer?: object|null|undefined, anonymous?: boolean }} [opts]
     *   peer      —— 传给 handler 的已认证身份；缺省为 owner
     *   anonymous —— true 表示宿主按 anonymous 放行、不传 peer
     */
    async request(path, body, method = "POST", raw, headers = {}, opts = {}) {
      const req = Readable.from([raw ?? JSON.stringify(body ?? {})]);
      req.method = method;
      req.url = "/session-manager/api" + path;
      req.headers = { host: "localhost", ...headers };

      // 决定 hander 收到的 peer
      // 真实 DSH 的 PeerScope 一定带 id（dsh-typert-protocol/src/types.ts:
      // `readonly id: PeerId`，Peer 类里是 randomUUID()）。删除预览凭据按
      // peer.id 绑定，所以 mock 不补 id 就与真实契约不符，会让删除一律 409。
      let peer;
      if (opts.anonymous === true) peer = undefined;
      else if (Object.hasOwn(opts, "peer")) peer = opts.peer;
      else peer = { id: "peer-owner-default", principal: { kind: "owner" } };

      // 真实 webServer 在 auth: required 且无 peer 时不会调用 handler，
      // 而是直接 503。这里复刻该行为，避免测试误以为"能进 handler"。
      if (routeAuth === "required" && peer === undefined) {
        return {
          status: 503,
          data: undefined,
          rejectedByHost: true,
        };
      }

      let status;
      let data;
      await handler(req, {
        writeHead(code) { status = code; },
        end(text) {
          if (text) {
            try { data = JSON.parse(text); } catch { data = text; }
          }
        },
      }, peer);
      return { status, data, rejectedByHost: false };
    },
  };
}
