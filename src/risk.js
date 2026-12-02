import { callBlockchainIQ } from "./core.js";

const HOUR = 3600e3;

/** Offset (ms) of America/New_York from UTC at the given instant. */
function etOffsetMs(at) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York", hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(at).map((x) => [x.type, x.value]),
  );
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(at.getTime() / 1000) * 1000;
}

/** Convert a Blockchain IQ event date + US Eastern time ("HH:MM" or null) to a UTC Date. */
export function eventInstant(date, time) {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = (time ?? "00:00").split(":").map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  let guess = wall - etOffsetMs(new Date(wall));
  guess = wall - etOffsetMs(new Date(guess)); // second pass settles DST edges
  return new Date(guess);
}

/**
 * Turn a market brief plus an event-risk calendar into a pre-trade verdict.
 *   hold    - a top-importance (3) event lands within 24h, or two or more within 48h
 *   caution - a top-importance event within 72h, a Blockchain IQ risk flag, or a violent move
 *   go      - nothing scheduled or flagged in the window
 * Pure function: no network, no wallet. `now` is injectable for tests.
 */
export function assessRisk({ brief, eventRisk }, { now = new Date(), bigMove24h = 8, bigMove7d = 20 } = {}) {
  const reasons = [];
  const events = [...(eventRisk?.events ?? []), ...(brief?.events ?? [])]
    .filter((e) => e?.date)
    .map((e) => ({ ...e, at: eventInstant(e.date, e.time) }))
    .filter((e) => e.at.getTime() >= now.getTime() - HOUR)
    .sort((a, b) => a.at - b.at);
  const seen = new Set();
  const upcoming = events.filter((e) => {
    const k = `${e.date}|${e.time}|${e.title}`;
    return seen.has(k) ? false : (seen.add(k), true);
  });
  const top = upcoming.filter((e) => e.importance === 3);
  const within = (e, h) => e.at.getTime() - now.getTime() <= h * HOUR;

  let verdict = "go";
  const raise = (v) => { if (v === "hold" || verdict === "go") verdict = v; };

  const t24 = top.filter((e) => within(e, 24));
  const t48 = top.filter((e) => within(e, 48));
  const t72 = top.filter((e) => within(e, 72));
  if (t24.length) { raise("hold"); reasons.push(`top-importance event within 24h: ${t24[0].title} (${t24[0].date} ${t24[0].time ?? "all day"} ET)`); }
  if (t48.length >= 2) { raise("hold"); reasons.push(`${t48.length} top-importance events within 48h`); }
  if (!t24.length && t72.length) { raise("caution"); reasons.push(`top-importance event within 72h: ${t72[0].title} (${t72[0].date})`); }

  for (const f of brief?.flags ?? []) { raise("caution"); reasons.push(`Blockchain IQ flag: ${f}`); }
  for (const c of brief?.coins ?? []) {
    if (Math.abs(c.change24h ?? 0) >= bigMove24h) { raise("caution"); reasons.push(`${String(c.symbol).toUpperCase()} moved ${c.change24h.toFixed(1)}% in 24h`); }
    else if (Math.abs(c.change7d ?? 0) >= bigMove7d) { raise("caution"); reasons.push(`${String(c.symbol).toUpperCase()} moved ${c.change7d.toFixed(1)}% in 7d`); }
  }
  if (!reasons.length) reasons.push("no top-importance events in the next 72h, no flags, no violent moves");

  return {
    verdict,
    reasons,
    nextTopEvent: top[0] ? { title: top[0].title, date: top[0].date, timeET: top[0].time ?? null, source: top[0].sourceUrl ?? null } : null,
    asOf: brief?.asOf ?? null,
    disclaimer: "Market data and analysis, not investment advice.",
  };
}

/** Buy the brief ($0.01) and event-risk ($0.05) and return { verdict..., settlements }. */
export async function pretradeCheck(payFetch, { days = 3, now } = {}) {
  const b = await callBlockchainIQ(payFetch, "brief");
  const e = await callBlockchainIQ(payFetch, "event-risk", { days, minImportance: 2 });
  return {
    ...assessRisk({ brief: b.data, eventRisk: e.data }, { now }),
    settlements: [b.settlement, e.settlement].filter(Boolean),
    costUsd: 0.06,
  };
}
