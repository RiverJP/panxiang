// Life-service consultation requests ("预约咨询"): validation, admin status labels
// and the WeCom group notice. Storage lives in server.js (data/leads.json).

export const MAX_STORED_LEADS = 5000;

export const LEAD_STATUSES = Object.freeze({
  new: "待联系",
  contacted: "已联系",
  converted: "已成交",
  invalid: "无效"
});

function cleanLine(value, maximumLength) {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, maximumLength);
}

// One field takes either a WeChat ID or a phone number.
// Phone: 7–15 digits, optional leading +, spaces and dashes ignored.
// WeChat ID: starts with a letter, 6–20 letters/digits/_/-.
export function classifyContact(raw) {
  const value = cleanLine(raw, 60);
  const compactPhone = value.replace(/[\s-]/g, "");
  if (/^\+?\d{7,15}$/.test(compactPhone)) return { type: "phone", value: compactPhone };
  if (/^[a-zA-Z][-_a-zA-Z0-9]{5,19}$/.test(value)) return { type: "wechat", value };
  return null;
}

export function normalizeLeadInput(input, services = []) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { error: "请求格式错误" };
  // Hidden field that people never see; bots that fill every input are dropped quietly.
  if (cleanLine(input.website, 200)) return { spam: true };
  const serviceId = cleanLine(input.serviceId, 80);
  const service = services.find((item) => item.id === serviceId);
  if (!service) return { error: "请选择要咨询的服务" };
  const contact = classifyContact(input.contact);
  if (!contact) return { error: "请填写正确的微信号或手机号" };
  const name = cleanLine(input.name, 20);
  const note = cleanLine(input.note, 300);
  return {
    lead: {
      serviceId: service.id,
      serviceTitle: service.title,
      name,
      contact: contact.value,
      contactType: contact.type,
      note
    }
  };
}

export function leadNoticeMarkdown(lead, { adminUrl = "" } = {}) {
  const time = new Date(lead.createdAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });
  const kind = lead.contactType === "phone" ? "手机号" : "微信号";
  const lines = [
    `**新的预约咨询：<font color="warning">${lead.serviceTitle}</font>**`,
    `> 称呼：${lead.name || "未填写"}`,
    `> ${kind}：${lead.contact}`,
    lead.note ? `> 留言：${lead.note}` : "",
    `> 时间：${time}`,
    adminUrl ? `[在后台查看](${adminUrl})` : ""
  ];
  return lines.filter(Boolean).join("\n");
}
