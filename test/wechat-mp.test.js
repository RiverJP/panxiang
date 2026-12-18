import test from "node:test";
import assert from "node:assert/strict";
import { buildTemplateData, createWechatMp, jssdkSignature, jssdkUrlAllowed } from "../src/wechat-mp.js";

test("JS-SDK signature matches the official example", () => {
  assert.equal(jssdkSignature({
    ticket: "sM4AOVdWfPE4DxkXGEs8VMCPGGVi4C3VM0P37wVUCFvkVAy_90u5h9nbSlYy3-Sl-HhTdfl2fzFy1AOcHKP7qg",
    nonceStr: "Wm3WZYTPz0wzccnW",
    timestamp: 1414587457,
    url: "http://mp.weixin.qq.com?params=value#fragment"
  }), "0f9de62fce790f9a083d5c99e95740ceb90c27ed");
});

test("only signs https pages on our own host", () => {
  assert.equal(jssdkUrlAllowed("https://reloadb.com/?view=orders", "https://reloadb.com"), true);
  assert.equal(jssdkUrlAllowed("http://reloadb.com/", "https://reloadb.com"), false);
  assert.equal(jssdkUrlAllowed("https://evil.example/", "https://reloadb.com"), false);
  assert.equal(jssdkUrlAllowed("not a url", "https://reloadb.com"), false);
});

test("template data follows keyword types and length limits", () => {
  const order = { id: "PX1766000000000abc", status: "recharge_success", phone: "+628131007191", productLabel: "Telkomsel 流量 60GB 30天（超长名称测试超长名称）", price: 46.19, statusUpdatedAt: "2026-12-19T01:30:00.000Z" };
  const data = buildTemplateData({ thing1: "product", character_string2: "phone", amount3: "amount", phrase4: "status", time5: "time", character_string6: "orderId" }, order);
  assert.equal([...data.thing1.value].length <= 20, true);
  assert.equal(data.character_string2.value, "+62813****191");
  assert.equal(data.amount3.value, "46.19元");
  assert.equal(data.phrase4.value, "充值成功");
  assert.equal(data.time5.value, "2026-12-19 09:30");
  assert.equal(data.character_string6.value, "PX1766000000000abc");
});

test("refund statuses use short phrases that fit a phrase keyword", () => {
  assert.equal(buildTemplateData({ phrase1: "status" }, { status: "refund_required" }).phrase1.value, "充值失败");
  assert.equal(buildTemplateData({ phrase1: "status" }, { status: "refunded" }).phrase1.value, "已退款");
});

test("caches the access token and the jsapi ticket", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url).split("?")[0]);
    const body = String(url).includes("stable_token") ? { access_token: "T1", expires_in: 7200 } : { errcode: 0, ticket: "K1", expires_in: 7200 };
    return { ok: true, json: async () => body };
  };
  const mp = createWechatMp({ env: { WECHAT_APPID: "wx1", WECHAT_APP_SECRET: "s" }, fetchImpl, now: () => 1_000_000 });
  const first = await mp.jssdkConfig("https://reloadb.com/");
  const second = await mp.jssdkConfig("https://reloadb.com/?view=orders");
  assert.equal(first.appId, "wx1");
  assert.equal(second.signature.length, 40);
  assert.deepEqual(calls, ["https://api.weixin.qq.com/cgi-bin/stable_token", "https://api.weixin.qq.com/cgi-bin/ticket/getticket"]);
});

test("refreshes an expired token once and retries", async () => {
  let tokenCalls = 0;
  let sendCalls = 0;
  const fetchImpl = async (url) => {
    if (String(url).includes("stable_token")) { tokenCalls += 1; return { ok: true, json: async () => ({ access_token: `T${tokenCalls}`, expires_in: 7200 }) }; }
    sendCalls += 1;
    return { ok: true, json: async () => (sendCalls === 1 ? { errcode: 42001, errmsg: "expired" } : { errcode: 0, errmsg: "ok", msgid: 1 }) };
  };
  const mp = createWechatMp({ env: { WECHAT_APPID: "wx1", WECHAT_APP_SECRET: "s" }, fetchImpl });
  const result = await mp.sendTemplateMessage({ touser: "o1", templateId: "t", data: {} });
  assert.equal(result.msgid, 1);
  assert.equal(tokenCalls, 2);
  assert.equal(sendCalls, 2);
});
