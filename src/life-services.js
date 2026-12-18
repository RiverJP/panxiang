export const MAX_LIFE_SERVICES = 100;

export const DEFAULT_LIFE_SERVICES = Object.freeze([
  Object.freeze({ id: "phone-unlock", title: "手机解锁（IMEI 注册）", description: "国内带来的手机在印尼插卡没信号、显示无服务？协助办理 IMEI 注册，解锁后正常使用印尼电话卡", enabled: true, sortOrder: 10 }),
  Object.freeze({ id: "driver-license", title: "印尼驾照办理", description: "协助办理印尼驾照（SIM），讲清办理条件、所需材料和流程，全程中文沟通", enabled: true, sortOrder: 20 }),
  Object.freeze({ id: "visa-consulting", title: "签证办理咨询", description: "签证类型、续签延期及材料准备咨询", enabled: true, sortOrder: 30 }),
  Object.freeze({ id: "other-services", title: "其他业务", description: "更多本地生活服务正在拓展中", enabled: true, sortOrder: 40 })
]);

// Optional detail page content. Multi-line fields keep line breaks: one material,
// step or Q/A per line. Empty fields are simply not shown.
export const SERVICE_DETAIL_LIMITS = Object.freeze({
  options: 300,   // 可选方案，每行一个，例如 "3 个月"；客户点选后随客服提醒一起发出
  price: 60,      // 费用，例如 "约 ¥300 起"
  duration: 60,   // 办理周期，例如 "3–5 个工作日"
  materials: 1000, // 所需材料，每行一项
  steps: 1000,    // 办理流程，每行一步
  faq: 2000,      // 常见问题，"问：…" 与 "答：…" 各占一行
  notes: 600      // 注意事项
});
const MULTILINE_DETAIL_FIELDS = new Set(["options", "materials", "steps", "faq", "notes"]);

export function serviceOptions(service) {
  return String(service?.detail?.options || "").split("\n").map((line) => line.trim()).filter(Boolean).slice(0, 12);
}

function cleanText(value, maximumLength) {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, maximumLength);
}

function cleanMultiline(value, maximumLength) {
  return String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ")
    .split("\n").map((line) => line.replace(/\s+/g, " ").trim()).join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, maximumLength);
}

export function normalizeServiceDetail(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const detail = {};
  for (const [field, limit] of Object.entries(SERVICE_DETAIL_LIMITS)) {
    const text = MULTILINE_DETAIL_FIELDS.has(field) ? cleanMultiline(value[field], limit) : cleanText(value[field], limit);
    if (text) detail[field] = text;
  }
  return Object.keys(detail).length ? detail : null;
}

export function normalizeLifeService(input, { requireId = true } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const id = cleanText(input.id, 80);
  const title = cleanText(input.title, 40);
  const description = cleanText(input.description, 240);
  const sortOrder = Number(input.sortOrder);
  if ((requireId && !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) || !title) return null;
  if (!Number.isSafeInteger(sortOrder) || sortOrder < 0 || sortOrder > 1_000_000) return null;
  if (typeof input.enabled !== "boolean") return null;
  const detail = normalizeServiceDetail(input.detail);
  return { ...(requireId ? { id } : {}), title, description, enabled: input.enabled, sortOrder, ...(detail ? { detail } : {}) };
}

export function normalizeLifeServices(value) {
  if (!Array.isArray(value)) return DEFAULT_LIFE_SERVICES.map((service) => ({ ...service }));
  const ids = new Set();
  const services = [];
  for (const item of value.slice(0, MAX_LIFE_SERVICES)) {
    const service = normalizeLifeService(item);
    if (!service || ids.has(service.id)) continue;
    ids.add(service.id);
    services.push(service);
  }
  return services;
}

export function validateLifeServicesStrict(value) {
  if (!Array.isArray(value)) throw new Error("生活服务数据必须是数组");
  if (value.length > MAX_LIFE_SERVICES) throw new Error(`生活服务数据超过 ${MAX_LIFE_SERVICES} 项上限`);

  const allowedFields = new Set(["id", "title", "description", "enabled", "sortOrder", "detail"]);
  const ids = new Set();
  return value.map((item, index) => {
    const itemNumber = index + 1;
    const service = normalizeLifeService(item);
    if (!service) throw new Error(`生活服务第 ${itemNumber} 项格式无效`);

    const unknownFields = Object.keys(item).filter((field) => !allowedFields.has(field));
    if (unknownFields.length) throw new Error(`生活服务第 ${itemNumber} 项包含未知字段：${unknownFields.join("、")}`);
    if (typeof item.id !== "string" || item.id !== service.id) throw new Error(`生活服务第 ${itemNumber} 项 ID 格式无效`);
    if (typeof item.title !== "string" || item.title !== service.title) throw new Error(`生活服务第 ${itemNumber} 项名称格式无效`);
    if (typeof item.description !== "string" || item.description !== service.description) throw new Error(`生活服务第 ${itemNumber} 项说明格式无效`);
    if (typeof item.sortOrder !== "number" || item.sortOrder !== service.sortOrder) throw new Error(`生活服务第 ${itemNumber} 项排序格式无效`);
    if (Object.hasOwn(item, "detail")) {
      const detail = item.detail;
      if (!detail || typeof detail !== "object" || Array.isArray(detail)) throw new Error(`生活服务第 ${itemNumber} 项详情格式无效`);
      const unknownDetail = Object.keys(detail).filter((field) => !Object.hasOwn(SERVICE_DETAIL_LIMITS, field));
      if (unknownDetail.length) throw new Error(`生活服务第 ${itemNumber} 项详情包含未知字段：${unknownDetail.join("、")}`);
      if (Object.values(detail).some((text) => typeof text !== "string")) throw new Error(`生活服务第 ${itemNumber} 项详情格式无效`);
    }
    if (ids.has(service.id)) throw new Error(`生活服务存在重复 ID：${service.id}`);
    ids.add(service.id);
    return service;
  });
}

export function compareLifeServices(left, right) {
  return Number(left.sortOrder) - Number(right.sortOrder)
    || String(left.title).localeCompare(String(right.title), "zh-CN", { numeric: true })
    || String(left.id).localeCompare(String(right.id));
}

export function publicLifeServices(value) {
  return normalizeLifeServices(value)
    .filter((service) => service.enabled)
    .sort(compareLifeServices)
    .map(({ id, title, description, detail }) => ({ id, title, description, ...(detail ? { detail } : {}) }));
}
