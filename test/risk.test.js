import { test } from "node:test";
import assert from "node:assert/strict";
import { assessRisk, eventInstant, pretradeCheck } from "../src/risk.js";
import { createPayFetch } from "../src/core.js";
import { mockFetch, testSigner, sampleBrief } from "./testlib.js";

const NOW = new Date("2026-12-10T12:00:00Z");
const ev = (date, time, title, importance) => ({ date, time, title, importance });

test("eventInstant converts US Eastern wall time to UTC (EST and EDT)", () => {
  assert.equal(eventInstant("2026-12-10", "08:30").toISOString(), "2026-12-10T13:30:00.000Z");
  assert.equal(eventInstant("2026-07-14", "08:30").toISOString(), "2026-07-14T12:30:00.000Z");
  assert.equal(eventInstant("2026-12-10", null).toISOString(), "2026-12-10T05:00:00.000Z");
});

test("go when the calendar is quiet", () => {
  const r = assessRisk({ brief: sampleBrief(), eventRisk: { events: [ev("2026-12-20", "10:00", "Retail sales", 2)] } }, { now: NOW });
  assert.equal(r.verdict, "go");
  assert.equal(r.nextTopEvent, null);
});

test("hold when a top-importance event is inside 24h", () => {
  const r = assessRisk({ brief: sampleBrief(), eventRisk: { events: [ev("2026-12-10", "20:00", "US CPI", 3)] } }, { now: NOW });
  assert.equal(r.verdict, "hold");
  assert.equal(r.nextTopEvent.title, "US CPI");
});

test("hold when two top-importance events land inside 48h", () => {
  const r = assessRisk({ brief: sampleBrief(), eventRisk: { events: [ev("2026-12-11", "20:00", "FOMC", 3), ev("2026-12-12", "06:00", "Jobs", 3)] } }, { now: NOW });
  assert.equal(r.verdict, "hold");
});

test("caution for a top event at 48-72h, a flag, or a violent move", () => {
  assert.equal(assessRisk({ brief: sampleBrief(), eventRisk: { events: [ev("2026-12-12", "08:30", "PPI", 3)] } }, { now: NOW }).verdict, "caution");
  assert.equal(assessRisk({ brief: sampleBrief({ flags: ["thin liquidity"] }), eventRisk: { events: [] } }, { now: NOW }).verdict, "caution");
  const wild = sampleBrief({ coins: [{ symbol: "sol", change24h: -9.2, change7d: 1 }] });
  const r = assessRisk({ brief: wild, eventRisk: { events: [] } }, { now: NOW });
  assert.equal(r.verdict, "caution");
  assert.match(r.reasons[0], /SOL moved -9.2% in 24h/);
});

test("hold is never downgraded by a later caution reason", () => {
  const r = assessRisk({ brief: sampleBrief({ flags: ["x"] }), eventRisk: { events: [ev("2026-12-10", "20:00", "FOMC", 3)] } }, { now: NOW });
  assert.equal(r.verdict, "hold");
});

test("past events and duplicates between brief and calendar are ignored or merged", () => {
  const dup = ev("2026-12-12", "08:30", "PPI", 3);
  const r = assessRisk({ brief: sampleBrief({ events: [dup, ev("2026-12-01", "08:30", "Old", 3)] }), eventRisk: { events: [dup] } }, { now: NOW });
  assert.equal(r.verdict, "caution");
  assert.equal(r.reasons.filter((x) => /PPI/.test(x)).length, 1);
});

test("pretradeCheck pays twice and returns settlements", async () => {
  const s = await testSigner();
  const bodies = { brief: { data: sampleBrief() }, "event-risk": { data: { events: [], highImportance: 0 } } };
  const pf = createPayFetch(s, { fetchImpl: mockFetch(10000, { bodies }) });
  const out = await pretradeCheck(pf, { now: NOW });
  assert.equal(out.verdict, "go");
  assert.equal(out.settlements.length, 2);
  assert.equal(s.signed, 2);
});
