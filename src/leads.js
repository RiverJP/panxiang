// "联系客服" clicks from a life-service page. The customer is sent straight to the
// WeCom customer-service chat; at the same moment the team group gets a notice
// naming the service (and the plan picked, if any), so the agent knows what the
// next new chat is about. Records are kept for the admin 咨询记录 list.
import { serviceOptions } from "./life-services.js";

export const MAX_STORED_LEADS = 5000;

export const LEAD_STATUSES = Object.freeze({
  new: "待跟进",
  contacted: "已沟通",
  converted: "已成交",
  invalid: "无效"
});

function cleanLine(value, maximumLength) {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, maximumLength);
}

export function normalizeLeadInput(input, services = []) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { error: "请求格式错误" };
  const serviceId = cleanLine(input.serviceId, 80);
  const service = services.find((item) => item.id === serviceId);
  if (!service) return { error: "服务不存在" };
  const options = serviceOptions(service);
  const option = cleanLine(input.option, 60);
  if (option && !options.includes(option)) return { error: "请选择有效的方案" };
  return { lead: { serviceId: service.id, serviceTitle: service.title, option } };
}

// Value for the customer-service link's scene_param, e.g. "phone-unlock|6 个月".
export function leadSceneParam(lead) {
  return [lead.serviceId, lead.option].filter(Boolean).join("|").slice(0, 120);
}

export function leadNoticeMarkdown(lead) {
  const time = new Date(lead.createdAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });
  return [
    `**有客户正在进入客服咨询：<font color="warning">${lead.serviceTitle}</font>**`,
    lead.option ? `> 选择的方案：${lead.option}` : "",
    `> 时间：${time}`,
    "> 请留意企业微信客服里的新会话"
  ].filter(Boolean).join("\n");
}
