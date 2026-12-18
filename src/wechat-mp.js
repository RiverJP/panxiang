import crypto from "node:crypto";

/**
 * Official-account (公众号) server APIs used by the storefront:
 *  - stable access_token (does not invalidate tokens held by other systems)
 *  - JS-SDK jsapi_ticket + signature for share cards
 *  - template messages for recharge results
 * Tokens and tickets are cached in memory and refreshed 5 minutes early.
 */
export function createWechatMp({ env = process.env, fetchImpl = fetch, now = () => Date.now() } = {}) {
  let tokenCache = null;
  let ticketCache = null;
  let tokenInflight = null;
  let ticketInflight = null;

  function configured() {
    return Boolean(env.WECHAT_APPID && env.WECHAT_APP_SECRET);
  }

  async function callJson(url, init) {
    const response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(10_000) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`微信接口 HTTP ${response.status}`);
    if (data.errcode && data.errcode !== 0) {
      const error = new Error(`微信接口错误 ${data.errcode}: ${data.errmsg || ""}`.trim());
      error.errcode = data.errcode;
      throw error;
    }
    return data;
  }

  async function accessToken({ force = false } = {}) {
    if (!configured()) throw new Error("WECHAT_APPID / WECHAT_APP_SECRET 未配置");
    if (!force && tokenCache && tokenCache.expiresAt > now()) return tokenCache.value;
    tokenInflight ||= (async () => {
      try {
        const data = await callJson("https://api.weixin.qq.com/cgi-bin/stable_token", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ grant_type: "client_credential", appid: env.WECHAT_APPID, secret: env.WECHAT_APP_SECRET, force_refresh: Boolean(force) })
        });
        if (!data.access_token) throw new Error("微信未返回 access_token");
        tokenCache = { value: data.access_token, expiresAt: now() + Math.max(60, Number(data.expires_in || 7200) - 300) * 1000 };
        return tokenCache.value;
      } finally {
        tokenInflight = null;
      }
    })();
    return tokenInflight;
  }

  async function withToken(work) {
    try {
      return await work(await accessToken());
    } catch (error) {
      // 40001 / 42001 / 40014: token invalid or expired → refresh once.
      if (![40001, 42001, 40014].includes(error.errcode)) throw error;
      tokenCache = null;
      return work(await accessToken({ force: true }));
    }
  }

  async function jsapiTicket() {
    if (ticketCache && ticketCache.expiresAt > now()) return ticketCache.value;
    ticketInflight ||= (async () => {
      try {
        const data = await withToken((token) => callJson(`https://api.weixin.qq.com/cgi-bin/ticket/getticket?access_token=${encodeURIComponent(token)}&type=jsapi`));
        if (!data.ticket) throw new Error("微信未返回 jsapi_ticket");
        ticketCache = { value: data.ticket, expiresAt: now() + Math.max(60, Number(data.expires_in || 7200) - 300) * 1000 };
        return ticketCache.value;
      } finally {
        ticketInflight = null;
      }
    })();
    return ticketInflight;
  }

  async function jssdkConfig(pageUrl) {
    const ticket = await jsapiTicket();
    const nonceStr = crypto.randomBytes(12).toString("hex");
    const timestamp = Math.floor(now() / 1000);
    return { appId: env.WECHAT_APPID, timestamp, nonceStr, signature: jssdkSignature({ ticket, nonceStr, timestamp, url: pageUrl }) };
  }

  async function sendTemplateMessage({ touser, templateId, url, data }) {
    return withToken((token) => callJson(`https://api.weixin.qq.com/cgi-bin/message/template/send?access_token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ touser, template_id: templateId, ...(url ? { url } : {}), data })
    }));
  }

  return { configured, accessToken, jsapiTicket, jssdkConfig, sendTemplateMessage };
}

/** JS-SDK signature: sha1 over the four fields in this exact order; url without the #fragment. */
export function jssdkSignature({ ticket, nonceStr, timestamp, url }) {
  const cleanUrl = String(url).split("#")[0];
  const raw = `jsapi_ticket=${ticket}&noncestr=${nonceStr}&timestamp=${timestamp}&url=${cleanUrl}`;
  return crypto.createHash("sha1").update(raw).digest("hex");
}

/** Only sign pages of our own site, so the endpoint cannot be used to sign other origins. */
export function jssdkUrlAllowed(pageUrl, publicBaseUrl) {
  try {
    const page = new URL(String(pageUrl));
    const base = new URL(String(publicBaseUrl));
    return page.protocol === "https:" && page.host === base.host;
  } catch {
    return false;
  }
}

export const RECHARGE_RESULT_STATUSES = {
  recharge_success: { short: "充值成功", long: "充值成功，请留意到账短信" },
  refund_required: { short: "充值失败", long: "充值未成功，我们将为您退款" },
  refunded: { short: "已退款", long: "充值未成功，款项已原路退回" }
};

/**
 * Build template-message data from a field map chosen to match the template
 * added in the 公众号 backend, e.g.
 *   {"thing1":"product","character_string2":"phone","amount3":"amount","phrase4":"status","time5":"time"}
 * Values: product, phone, amount, status, statusLong, time, orderId.
 * Each value is cut to the length limit of its keyword type.
 */
export function buildTemplateData(fieldMap, order, { now = new Date() } = {}) {
  const meta = RECHARGE_RESULT_STATUSES[order.status] || { short: order.status, long: order.status };
  const phone = String(order.phone || "");
  const values = {
    product: order.productLabel || order.productId || "",
    phone: phone.length > 7 ? `${phone.slice(0, 6)}****${phone.slice(-3)}` : phone,
    amount: `¥${Number(order.price || 0).toFixed(2)}`,
    status: meta.short,
    statusLong: meta.long,
    time: formatChinaTime(order.statusUpdatedAt || now),
    orderId: order.id || ""
  };
  const limits = { thing: 20, phrase: 5, character_string: 32, number: 32, letter: 32, symbol: 5, amount: 20, time: 32, date: 32, const: 20, name: 10, car_number: 8, phone_number: 17 };
  const data = {};
  for (const [keyword, source] of Object.entries(fieldMap || {})) {
    const type = keyword.replace(/\d+$/, "");
    let value = String(values[source] ?? source ?? "");
    if (type === "amount") value = value.replace(/^¥/, "") + "元";
    if (type === "character_string" || type === "letter") value = value.replace(/[^\x20-\x7e]/g, "");
    const limit = limits[type] || 20;
    data[keyword] = { value: [...value].slice(0, limit).join("") };
  }
  return data;
}

function formatChinaTime(value) {
  const date = new Date(value);
  const parts = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })
    .formatToParts(Number.isNaN(date.getTime()) ? new Date() : date)
    .reduce((acc, part) => ({ ...acc, [part.type]: part.value }), {});
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}
