#!/usr/bin/env node
// Panxiang Recharge health check. Runs every 15 minutes from panxiang-health.timer.
// Alerts go to a WeCom (企业微信) group robot when ALERT_WECOM_WEBHOOK is set in
// /etc/panxiang-health.env; otherwise they are only written to the journal.
// The same problem is re-sent at most every REPEAT_HOURS; a recovery notice is sent once it clears.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import tls from "node:tls";

const APP = "/opt/panxiang-recharge";
const DOMAIN = process.env.HEALTH_DOMAIN || "reloadb.com";
const BACKUP_DIR = "/var/backups/panxiang";
const STATE_FILE = "/var/lib/panxiang-health/state.json";
const WEBHOOK = process.env.ALERT_WECOM_WEBHOOK || "";
const REPEAT_HOURS = Number(process.env.ALERT_REPEAT_HOURS || 6);
const H = 3600 * 1000;
const now = Date.now();
const problems = []; // { key, text }

const add = (key, text) => problems.push({ key, text });
const ageHours = (ms) => (now - ms) / H;
const fmtH = (h) => (h >= 48 ? `${Math.round(h / 24)} 天` : `${Math.round(h)} 小时`);

async function check(name, fn) {
  try { await fn(); } catch (error) { add(`check-error:${name}`, `检查「${name}」本身出错：${error.message}`); }
}

await check("服务进程", () => {
  let state = "unknown";
  try { state = execFileSync("systemctl", ["is-active", "panxiang"], { encoding: "utf8" }).trim(); } catch (e) { state = String(e.stdout || "inactive").trim(); }
  if (state !== "active") add("service", `panxiang 服务状态异常：${state}`);
});

await check("网站访问", async () => {
  try {
    const res = await fetch(`https://${DOMAIN}/api/health`, { signal: AbortSignal.timeout(10000) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.ok !== true) add("http", `https://${DOMAIN}/api/health 返回 ${res.status}`);
  } catch (error) {
    add("http", `https://${DOMAIN} 无法访问：${error.cause?.code || error.message}`);
  }
});

await check("证书", () => new Promise((resolve) => {
  const socket = tls.connect({ host: DOMAIN, port: 443, servername: DOMAIN, rejectUnauthorized: false, timeout: 10000 }, () => {
    const cert = socket.getPeerCertificate();
    socket.end();
    const days = (Date.parse(cert.valid_to) - now) / (24 * H);
    if (!Number.isFinite(days)) add("cert", `${DOMAIN} 证书读取失败`);
    else if (days < 14) add("cert", `${DOMAIN} 证书还有 ${Math.floor(days)} 天到期（自动续期可能失败）`);
    resolve();
  });
  socket.on("error", (error) => { add("cert", `${DOMAIN} 证书检查失败：${error.message}`); resolve(); });
  socket.on("timeout", () => { socket.destroy(); add("cert", `${DOMAIN} 证书检查超时`); resolve(); });
}));

await check("商品同步", () => {
  const meta = JSON.parse(readFileSync(`${APP}/data/sync-meta.json`, "utf8"));
  const age = ageHours(Date.parse(meta.completedAt));
  if (!Number.isFinite(age) || age > 36) add("sync-stale", `ReloadN 商品同步已 ${fmtH(age)} 没有成功（正常每天一次）`);
  const missing = Array.isArray(meta.missingPublished) ? meta.missingPublished : [];
  if (missing.length) add(`sync-missing:${[...missing].sort().join(",")}`, `${missing.length} 个已上架商品不在 ReloadN 最新目录中（满 72 小时会自动下架）：${missing.join("、")}`);
  const auto = Array.isArray(meta.autoUnpublished) ? meta.autoUnpublished : [];
  if (auto.length) add(`sync-unpublished:${meta.completedAt}`, `同步已自动下架 ${auto.length} 个连续 72 小时缺货的商品：${auto.join("、")}`);
});

await check("订单", () => {
  const db = new DatabaseSync(`${APP}/data/orders.sqlite`, { readOnly: true });
  const rows = db.prepare("SELECT out_trade_no, status, updated_at FROM orders WHERE status IN ('paid_pending_recharge','recharge_processing','refund_required','manual_review')").all();
  db.close();
  const stuck = rows.filter((row) => ["refund_required", "manual_review"].includes(row.status) || ageHours(Date.parse(row.updated_at)) > 0.5);
  if (stuck.length) {
    const label = { paid_pending_recharge: "已付款待充值", recharge_processing: "充值处理中", refund_required: "需要退款", manual_review: "需人工处理" };
    add(`orders:${stuck.map((r) => `${r.out_trade_no}/${r.status}`).sort().join(",")}`,
      `${stuck.length} 笔订单需要处理：` + stuck.map((r) => `${r.out_trade_no}（${label[r.status] || r.status}，${fmtH(ageHours(Date.parse(r.updated_at)))}前）`).join("；"));
  }
});

await check("汇率", () => {
  const age = ageHours(statSync(`${APP}/data/fx.json`).mtimeMs);
  if (age > 26) add("fx", `汇率已 ${fmtH(age)} 没有更新，售价可能不准`);
});

await check("备份", () => {
  const files = readdirSync(BACKUP_DIR).filter((f) => /^panxiang-.*\.tar\.gz$/.test(f));
  const newest = Math.max(0, ...files.map((f) => statSync(`${BACKUP_DIR}/${f}`).mtimeMs));
  if (!newest || ageHours(newest) > 36) add("backup", newest ? `最近一次备份是 ${fmtH(ageHours(newest))}前` : "没有找到任何备份");
});

// Supplier prepaid balance: when it runs out, paid orders cannot be recharged and must be refunded.
// Threshold in IDR: SUPPLIER_BALANCE_ALERT_IDR in /etc/panxiang-health.env (default 1,000,000).
await check("供应商余额", async () => {
  const threshold = Number(process.env.SUPPLIER_BALANCE_ALERT_IDR || 1_000_000);
  for (const [key, value] of Object.entries(parseEnvFile(`${APP}/.env`))) {
    if (key.startsWith("SUPPLIER_") && process.env[key] === undefined) process.env[key] = value;
  }
  const { supplierRequest } = await import(`${APP}/src/provider.js`);
  const response = await supplierRequest("GET", "/v1/balance");
  const balance = Number(response?.data?.balance);
  if (!Number.isFinite(balance)) { add("balance-read", "ReloadN 余额读取失败（接口返回格式异常）"); return; }
  if (balance < threshold) {
    const fmt = (n) => Math.round(n).toLocaleString("en-US");
    add(`balance:${Math.floor(balance / 250_000)}`, `ReloadN 余额只剩 ${fmt(balance)} 印尼盾（低于 ${fmt(threshold)}），请尽快充值，否则新订单会充值失败`);
  }
});

function parseEnvFile(path) {
  const out = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    out[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}

// The admin panel port and FTP were closed on 2026-12-19; alert if something opens them to the internet again.
await check("对外端口", () => {
  const listening = execFileSync("ss", ["-tlnH"], { encoding: "utf8" });
  const exposed = [...listening.matchAll(/^\S+\s+\d+\s+\d+\s+(\S+):(\d+)\s/gm)]
    .filter(([, addr, port]) => !/^(127\.|\[::1\]|\[::ffff:127\.)/.test(addr) && !addr.startsWith("127.") && !["22", "80", "443"].includes(port) && !addr.includes("%lo"))
    .map(([, addr, port]) => `${addr}:${port}`);
  const unique = [...new Set(exposed)].sort();
  if (unique.length) add(`ports:${unique.join(",")}`, `有程序对外监听了非预期端口：${unique.join("、")}（只应有 22/80/443）`);
});

await check("磁盘", () => {
  const line = execFileSync("df", ["-P", "/"], { encoding: "utf8" }).trim().split("\n").pop();
  const used = Number(line.split(/\s+/)[4].replace("%", ""));
  if (used >= 85) add("disk", `系统盘已使用 ${used}%`);
});

// ---- de-duplicate, notify ----
let state = {};
try { state = JSON.parse(readFileSync(STATE_FILE, "utf8")); } catch { state = {}; }
const active = state.active || {};
const toSend = [];
const nextActive = {};
for (const p of problems) {
  const prev = active[p.key];
  const due = !prev || now - prev.lastSentAt >= REPEAT_HOURS * H;
  nextActive[p.key] = { text: p.text, since: prev?.since || now, lastSentAt: due ? now : prev.lastSentAt };
  if (due) toSend.push(`⚠️ ${p.text}`);
}
for (const [key, prev] of Object.entries(active)) {
  if (!nextActive[key] && !key.startsWith("sync-unpublished:")) toSend.push(`✅ 已恢复：${prev.text}`);
}

for (const p of problems) console.log(`PROBLEM ${p.text}`);
if (!problems.length) console.log("all checks passed");

if (toSend.length) {
  const content = `【盼享随充 监控】${new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false })}\n` + toSend.join("\n");
  if (WEBHOOK) {
    const res = await fetch(WEBHOOK, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ msgtype: "text", text: { content } }), signal: AbortSignal.timeout(10000) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.errcode !== 0) { console.error(`alert send failed: ${res.status} ${body.errmsg || ""}`); process.exitCode = 1; }
    else console.log(`alert sent (${toSend.length} lines)`);
  } else {
    console.log("ALERT_WECOM_WEBHOOK not set; alert only logged:\n" + content);
  }
}

mkdirSync("/var/lib/panxiang-health", { recursive: true });
writeFileSync(STATE_FILE, JSON.stringify({ active: nextActive, lastRunAt: now }, null, 2));
