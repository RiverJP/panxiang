import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildDashboard, createStatsStore, normalizeTrackInput, statsDay } from "../src/stats.js";

const visitor = "a1b2c3d4e5f6a7b8c9d0";
const NOW = Date.parse("2026-12-19T04:00:00Z"); // 12:00 in Asia/Shanghai

test("only known events with a sane visitor id and key are accepted", () => {
  assert.deepEqual(normalizeTrackInput({ event: "service_open", key: "phone-unlock", visitor }), { event: "service_open", key: "phone-unlock", visitor });
  assert.equal(normalizeTrackInput({ event: "drop_table", key: "", visitor }), null);
  assert.equal(normalizeTrackInput({ event: "page_view", key: "home", visitor: "short" }), null);
  assert.equal(normalizeTrackInput({ event: "page_view", key: "<script>", visitor }), null);
});

test("days follow Asia/Shanghai", () => {
  assert.equal(statsDay(Date.parse("2026-12-18T16:30:00Z")), "2026-12-19");
  assert.equal(statsDay(Date.parse("2026-12-18T15:30:00Z")), "2026-12-18");
});

test("store counts hits and unique visitors per day and builds the dashboard", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "px-stats-"));
  const store = createStatsStore({ file: path.join(dir, "stats.sqlite"), salt: "test" });
  try {
    const other = "zzzzzzzzzzzzzzzzzzzz";
    store.record({ event: "page_view", key: "home", visitor }, NOW);
    store.record({ event: "page_view", key: "home", visitor }, NOW);
    store.record({ event: "page_view", key: "recharge", visitor }, NOW);
    store.record({ event: "page_view", key: "home", visitor: other }, NOW);
    store.record({ event: "service_open", key: "phone-unlock", visitor: other }, NOW);
    store.record({ event: "contact", key: "phone-unlock", visitor: other }, NOW);
    store.record({ event: "page_view", key: "home", visitor }, NOW - 86400 * 1000);
    const today = statsDay(NOW);
    const raw = store.query(statsDay(NOW - 6 * 86400 * 1000), today);
    assert.equal(raw.dailyVisitors[today], 2);
    assert.equal(raw.rangeVisitors, 2);
    const orders = [
      { createdAt: "2026-12-19T03:00:00Z", status: "recharge_success" },
      { createdAt: "2026-12-19T03:10:00Z", status: "pending_payment" },
      { createdAt: "2026-12-19T03:20:00Z", status: "refunded" }
    ];
    const board = buildDashboard({ ...raw, orders, services: [{ id: "phone-unlock", title: "手机解锁" }, { id: "driver-license", title: "驾照" }], days: 7, now: NOW });
    const day = board.days[0];
    assert.equal(day.day, today);
    assert.equal(day.visitors, 2);
    assert.equal(day.pageViews, 4);
    assert.equal(day.rechargeViewers, 1);
    assert.deepEqual([day.serviceOpens, day.contacts], [1, 1]);
    assert.deepEqual([day.ordersCreated, day.ordersPaid, day.ordersSuccess], [3, 2, 1]);
    assert.equal(board.days.length, 7);
    assert.equal(board.services[0].id, "phone-unlock");
    assert.equal(board.services.find((s) => s.id === "driver-license").opens, 0);
    assert.equal(board.totals.payRate, 66.7);
    assert.equal(board.totals.successRate, 50);
    assert.equal(board.totals.orderRate, 300);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
