import test from "node:test";
import assert from "node:assert/strict";
import { leadNoticeMarkdown, leadSceneParam, normalizeLeadInput } from "../src/leads.js";
import { normalizeLifeService, publicLifeServices, serviceOptions, validateLifeServicesStrict } from "../src/life-services.js";

const services = [
  { id: "phone-unlock", title: "手机解锁（IMEI 注册）", detail: { options: "3 个月\n6 个月\n1 年" } },
  { id: "visa-consulting", title: "签证办理咨询" }
];

test("a contact click needs a known service and, if given, one of its plans", () => {
  assert.match(normalizeLeadInput({ serviceId: "nope" }, services).error, /服务不存在/);
  assert.match(normalizeLeadInput({ serviceId: "phone-unlock", option: "2 年" }, services).error, /方案/);
  assert.deepEqual(normalizeLeadInput({ serviceId: "phone-unlock", option: " 6 个月 " }, services).lead, { serviceId: "phone-unlock", serviceTitle: "手机解锁（IMEI 注册）", option: "6 个月" });
  assert.deepEqual(normalizeLeadInput({ serviceId: "visa-consulting" }, services).lead, { serviceId: "visa-consulting", serviceTitle: "签证办理咨询", option: "" });
});

test("group notice names the service and the plan", () => {
  const text = leadNoticeMarkdown({ serviceTitle: "手机解锁（IMEI 注册）", option: "1 年", createdAt: "2026-12-19T02:00:00Z" });
  assert.match(text, /手机解锁（IMEI 注册）/);
  assert.match(text, /选择的方案：1 年/);
  assert.match(text, /10:00:00/);
  assert.doesNotMatch(leadNoticeMarkdown({ serviceTitle: "签证办理咨询", option: "", createdAt: "2026-12-19T02:00:00Z" }), /方案/);
});

test("scene param carries service and plan", () => {
  assert.equal(leadSceneParam({ serviceId: "phone-unlock", option: "6 个月" }), "phone-unlock|6 个月");
  assert.equal(leadSceneParam({ serviceId: "visa-consulting", option: "" }), "visa-consulting");
});

test("service detail keeps line breaks and drops empty fields", () => {
  const service = normalizeLifeService({ id: "a", title: "服务", description: "", enabled: true, sortOrder: 1, detail: { options: "3 个月\n\n6 个月 ", price: " 约 ¥300 起 ", materials: "护照\r\n\r\n\r\n入境章页 ", faq: "" } });
  assert.deepEqual(service.detail, { options: "3 个月\n\n6 个月", price: "约 ¥300 起", materials: "护照\n\n入境章页" });
  assert.deepEqual(serviceOptions(service), ["3 个月", "6 个月"]);
  assert.equal("detail" in normalizeLifeService({ id: "b", title: "服务", description: "", enabled: true, sortOrder: 1, detail: { faq: "  " } }), false);
  assert.deepEqual(publicLifeServices([service])[0].detail, service.detail);
  assert.throws(() => validateLifeServicesStrict([{ ...service, detail: { price: "1", hack: "x" } }]), /未知字段/);
});
