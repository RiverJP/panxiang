import test from "node:test";
import assert from "node:assert/strict";
import { classifyContact, leadNoticeMarkdown, normalizeLeadInput } from "../src/leads.js";
import { normalizeLifeService, publicLifeServices, validateLifeServicesStrict } from "../src/life-services.js";

const services = [{ id: "phone-unlock", title: "手机解锁（IMEI 注册）" }];

test("contact accepts a phone number or a WeChat ID", () => {
  assert.deepEqual(classifyContact(" +62 812-3456-7890 "), { type: "phone", value: "+6281234567890" });
  assert.deepEqual(classifyContact("13800138000"), { type: "phone", value: "13800138000" });
  assert.deepEqual(classifyContact("wxid_abc123"), { type: "wechat", value: "wxid_abc123" });
  assert.equal(classifyContact("abc"), null);
  assert.equal(classifyContact("123"), null);
  assert.equal(classifyContact("加我微信"), null);
});

test("lead input needs a known service and a valid contact", () => {
  assert.match(normalizeLeadInput({ serviceId: "nope", contact: "13800138000" }, services).error, /选择/);
  assert.match(normalizeLeadInput({ serviceId: "phone-unlock", contact: "" }, services).error, /微信号或手机号/);
  const { lead } = normalizeLeadInput({ serviceId: "phone-unlock", contact: "lisi_2026", name: "  李四 ", note: "iPhone 15\n国内买的" }, services);
  assert.deepEqual(lead, { serviceId: "phone-unlock", serviceTitle: "手机解锁（IMEI 注册）", name: "李四", contact: "lisi_2026", contactType: "wechat", note: "iPhone 15 国内买的" });
});

test("the hidden honeypot field marks bot submissions", () => {
  assert.deepEqual(normalizeLeadInput({ serviceId: "phone-unlock", contact: "13800138000", website: "http://spam" }, services), { spam: true });
});

test("WeCom notice names the service and the contact", () => {
  const text = leadNoticeMarkdown({ serviceTitle: "印尼驾照办理", name: "", contact: "13800138000", contactType: "phone", note: "", createdAt: "2026-12-19T02:00:00Z" });
  assert.match(text, /印尼驾照办理/);
  assert.match(text, /手机号：13800138000/);
  assert.match(text, /未填写/);
  assert.doesNotMatch(text, /留言/);
});

test("service detail keeps line breaks and drops empty fields", () => {
  const service = normalizeLifeService({ id: "a", title: "服务", description: "", enabled: true, sortOrder: 1, detail: { price: " 约 ¥300 起 ", materials: "护照\r\n\r\n\r\n入境章页 ", faq: "" } });
  assert.deepEqual(service.detail, { price: "约 ¥300 起", materials: "护照\n\n入境章页" });
  assert.equal("detail" in normalizeLifeService({ id: "b", title: "服务", description: "", enabled: true, sortOrder: 1, detail: { faq: "  " } }), false);
  assert.deepEqual(publicLifeServices([service])[0].detail, service.detail);
  assert.throws(() => validateLifeServicesStrict([{ ...service, detail: { price: "1", hack: "x" } }]), /未知字段/);
});
