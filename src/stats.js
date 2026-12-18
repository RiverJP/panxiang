// Lightweight first-party visit statistics for the admin 数据看板.
// The browser keeps a random visitor id; the server stores only a salted hash of it,
// so no personal data, no cookies, no third-party tracker. Days are Asia/Shanghai.
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export const TRACK_EVENTS = Object.freeze({
  page_view: "页面浏览",      // key = route (home / recharge / orders / order / me)
  service_open: "服务点开",   // key = service id
  contact: "联系客服",        // key = service id, or "general" / "order"
  checkout_open: "打开确认支付", // key = product id
  recharge_again: "再充一次"   // key = product id
});

const PAID_STATUSES = new Set(["paid_pending_recharge", "recharge_processing", "recharge_success", "refund_required", "manual_review", "refunded"]);
const KEEP_DAYS = 400;

export function statsDay(time = Date.now()) {
  return new Date(Number(time) + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

// Traffic source from links like reloadb.com/?from=imei1 : letters, digits, - _ . only.
export function normalizeSource(value) {
  const source = String(value ?? "").trim().toLowerCase();
  return /^[a-z0-9][a-z0-9_.-]{0,39}$/.test(source) ? source : "";
}

export function normalizeTrackInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const event = String(input.event || "");
  if (!Object.hasOwn(TRACK_EVENTS, event)) return null;
  const visitor = String(input.visitor || "");
  if (!/^[a-zA-Z0-9-]{16,64}$/.test(visitor)) return null;
  const key = String(input.key ?? "").trim();
  if (!/^[a-zA-Z0-9_.-]{0,80}$/.test(key)) return null;
  return { event, key, visitor, source: normalizeSource(input.source) };
}

export function createStatsStore({ file, salt }) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS events (
      day TEXT NOT NULL,
      event TEXT NOT NULL,
      key TEXT NOT NULL,
      visitor TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (day, event, key, visitor)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS source_events (
      day TEXT NOT NULL,
      source TEXT NOT NULL,
      event TEXT NOT NULL,
      visitor TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (day, source, event, visitor)
    ) STRICT;
  `);
  const upsert = db.prepare("INSERT INTO events (day, event, key, visitor, count) VALUES (?, ?, ?, ?, 1) ON CONFLICT(day, event, key, visitor) DO UPDATE SET count = count + 1");
  const upsertSource = db.prepare("INSERT INTO source_events (day, source, event, visitor, count) VALUES (?, ?, ?, ?, 1) ON CONFLICT(day, source, event, visitor) DO UPDATE SET count = count + 1");
  const rangeQuery = db.prepare("SELECT day, event, key, COUNT(*) AS visitors, SUM(count) AS hits FROM events WHERE day >= ? AND day <= ? GROUP BY day, event, key");
  const dailyVisitorsQuery = db.prepare("SELECT day, COUNT(DISTINCT visitor) AS visitors FROM events WHERE day >= ? AND day <= ? GROUP BY day");
  const rangeVisitorsQuery = db.prepare("SELECT COUNT(DISTINCT visitor) AS visitors FROM events WHERE day >= ? AND day <= ?");
  const sourceEventsQuery = db.prepare("SELECT source, event, COUNT(DISTINCT visitor) AS visitors, SUM(count) AS hits FROM source_events WHERE day >= ? AND day <= ? GROUP BY source, event");
  const sourceVisitorsQuery = db.prepare("SELECT source, COUNT(DISTINCT visitor) AS visitors FROM source_events WHERE day >= ? AND day <= ? GROUP BY source");
  const prune = db.prepare("DELETE FROM events WHERE day < ?");
  const pruneSources = db.prepare("DELETE FROM source_events WHERE day < ?");
  let lastPruneDay = "";

  return {
    record({ event, key, visitor, source = "" }, now = Date.now()) {
      const day = statsDay(now);
      const hashed = crypto.createHmac("sha256", salt).update(visitor).digest("base64url").slice(0, 22);
      upsert.run(day, event, key, hashed);
      if (source) upsertSource.run(day, source, event, hashed);
      if (day !== lastPruneDay) {
        lastPruneDay = day;
        const cutoff = statsDay(now - KEEP_DAYS * 86400 * 1000);
        prune.run(cutoff);
        pruneSources.run(cutoff);
      }
    },
    query(fromDay, toDay) {
      const numbers = (row) => ({ ...row, visitors: Number(row.visitors), hits: Number(row.hits) });
      return {
        rows: rangeQuery.all(fromDay, toDay).map(numbers),
        dailyVisitors: Object.fromEntries(dailyVisitorsQuery.all(fromDay, toDay).map((row) => [row.day, Number(row.visitors)])),
        rangeVisitors: Number(rangeVisitorsQuery.get(fromDay, toDay)?.visitors || 0),
        sourceRows: sourceEventsQuery.all(fromDay, toDay).map(numbers),
        sourceVisitors: Object.fromEntries(sourceVisitorsQuery.all(fromDay, toDay).map((row) => [row.source, Number(row.visitors)]))
      };
    },
    close() { db.close(); }
  };
}

// Turn raw counts + orders into the dashboard: one row per day, per-service and
// per-source tables, and totals.
export function buildDashboard({ rows, dailyVisitors, rangeVisitors, sourceRows = [], sourceVisitors = {}, orders = [], services = [], days, now = Date.now() }) {
  const dayList = [];
  for (let index = days - 1; index >= 0; index -= 1) dayList.push(statsDay(now - index * 86400 * 1000));
  const blank = () => ({ visitors: 0, pageViews: 0, homeViews: 0, rechargeViewers: 0, serviceOpens: 0, contacts: 0, checkoutOpens: 0, rechargeAgain: 0, ordersCreated: 0, ordersPaid: 0, ordersSuccess: 0 });
  const byDay = Object.fromEntries(dayList.map((day) => [day, { day, ...blank() }]));
  const byService = new Map(services.map((service) => [service.id, { id: service.id, title: service.title, opens: 0, openVisitors: 0, contacts: 0, contactVisitors: 0 }]));
  const serviceRow = (id) => {
    if (!byService.has(id)) byService.set(id, { id, title: id === "general" ? "首页“联系企业微信客服”" : id === "order" ? "订单页“联系客服”" : id, opens: 0, openVisitors: 0, contacts: 0, contactVisitors: 0 });
    return byService.get(id);
  };

  for (const row of rows) {
    const day = byDay[row.day];
    if (!day) continue;
    if (row.event === "page_view") {
      day.pageViews += row.hits;
      if (row.key === "home") day.homeViews += row.hits;
      if (row.key === "recharge") day.rechargeViewers += row.visitors;
    } else if (row.event === "service_open") {
      day.serviceOpens += row.hits;
      const service = serviceRow(row.key);
      service.opens += row.hits;
      service.openVisitors += row.visitors;
    } else if (row.event === "contact") {
      day.contacts += row.hits;
      const service = serviceRow(row.key);
      service.contacts += row.hits;
      service.contactVisitors += row.visitors;
    } else if (row.event === "checkout_open") {
      day.checkoutOpens += row.hits;
    } else if (row.event === "recharge_again") {
      day.rechargeAgain += row.hits;
    }
  }
  for (const [dayKey, visitors] of Object.entries(dailyVisitors || {})) if (byDay[dayKey]) byDay[dayKey].visitors = visitors;

  const bySource = new Map();
  const sourceRow = (source) => {
    if (!bySource.has(source)) bySource.set(source, { source, visitors: 0, serviceOpens: 0, contacts: 0, contactVisitors: 0, checkoutOpens: 0, ordersCreated: 0, ordersPaid: 0, ordersSuccess: 0, revenue: 0 });
    return bySource.get(source);
  };
  for (const row of sourceRows) {
    const item = sourceRow(row.source);
    if (row.event === "service_open") item.serviceOpens += row.hits;
    if (row.event === "contact") { item.contacts += row.hits; item.contactVisitors += row.visitors; }
    if (row.event === "checkout_open") item.checkoutOpens += row.hits;
  }
  for (const [source, visitors] of Object.entries(sourceVisitors || {})) sourceRow(source).visitors = visitors;

  for (const order of orders) {
    const day = byDay[statsDay(Date.parse(order.createdAt))];
    if (!day) continue;
    const paid = PAID_STATUSES.has(order.status);
    day.ordersCreated += 1;
    if (paid) day.ordersPaid += 1;
    if (order.status === "recharge_success") day.ordersSuccess += 1;
    if (order.source) {
      const item = sourceRow(order.source);
      item.ordersCreated += 1;
      if (paid) item.ordersPaid += 1;
      if (order.status === "recharge_success") {
        item.ordersSuccess += 1;
        item.revenue = Math.round((item.revenue + Number(order.price || 0)) * 100) / 100;
      }
    }
  }

  const list = dayList.map((day) => byDay[day]);
  const sum = (field) => list.reduce((total, day) => total + day[field], 0);
  const totals = Object.fromEntries(Object.keys(blank()).map((field) => [field, sum(field)]));
  totals.visitors = Number(rangeVisitors || 0);
  const rate = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : null);
  totals.payRate = rate(totals.ordersPaid, totals.ordersCreated);       // 下单后完成支付
  totals.successRate = rate(totals.ordersSuccess, totals.ordersPaid);   // 支付后充值成功
  totals.orderRate = rate(totals.ordersCreated, sum("rechargeViewers")); // 进入充值页后下单
  const sourcedVisitors = [...bySource.values()].reduce((total, item) => total + item.visitors, 0);
  return {
    days: list.reverse(),
    services: [...byService.values()].sort((left, right) => right.opens + right.contacts - (left.opens + left.contacts)),
    sources: [...bySource.values()].sort((left, right) => right.visitors - left.visitors || right.contacts - left.contacts),
    // Visitors without a ?from= link (menu, search, direct), approximate when one person came both ways.
    unsourcedVisitors: Math.max(0, totals.visitors - sourcedVisitors),
    totals
  };
}
