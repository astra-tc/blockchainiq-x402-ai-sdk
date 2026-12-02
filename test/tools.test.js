import { test } from "node:test";
import assert from "node:assert/strict";
import { generateText, tool, stepCountIs } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { z } from "zod";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { blockchainIQTools, gateTool } from "../src/index.js";
import { mockFetch, sampleBrief, testSigner } from "./testlib.js";

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
const toolCallResult = (toolName, input = {}) => ({
  content: [{ type: "tool-call", toolCallId: `c-${toolName}`, toolName, input: JSON.stringify(input) }],
  finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage, warnings: [],
});
const textResult = (text) => ({ content: [{ type: "text", text }], finishReason: { unified: "stop", raw: "stop" }, usage, warnings: [] });

const soon = (hoursAhead) => { // an ET date+time landing roughly `hoursAhead` from now
  const t = new Date(Date.now() + hoursAhead * 3600e3);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(t).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
};
const bodiesWith = (events) => ({ brief: { data: sampleBrief() }, "event-risk": { data: { events, highImportance: events.length } } });

test("exposes three tools with schemas", () => {
  const t = blockchainIQTools({ privateKey: generatePrivateKey(), fetchImpl: mockFetch(10000) });
  assert.deepEqual(Object.keys(t), ["blockchainiq_market_brief", "blockchainiq_event_risk", "blockchainiq_pretrade_check"]);
  for (const x of Object.values(t)) assert.ok(x.description && x.inputSchema && x.execute);
});

test("requires a signer", () => {
  assert.throws(() => blockchainIQTools({}), /account.*privateKey/);
});

test("a model can call the brief tool through generateText; payment is signed and the tx hash surfaces", async () => {
  const s = await testSigner();
  const settled = [];
  const tools = blockchainIQTools({ account: s, fetchImpl: mockFetch(10000, { bodies: bodiesWith([]) }), onSettlement: (x) => settled.push(x) });
  const model = new MockLanguageModelV3({ doGenerate: [toolCallResult("blockchainiq_market_brief"), textResult("BTC looks calm.")] });
  const res = await generateText({ model, tools, prompt: "market check", stopWhen: stepCountIs(3) });
  assert.equal(res.text, "BTC looks calm.");
  assert.equal(s.signed, 1);
  assert.equal(settled[0].transaction, "0xabc");
  assert.equal(res.toolResults[0]?.output?.settlement?.transaction ?? res.steps[0].toolResults[0].output.settlement.transaction, "0xabc");
});

test("over-cap price is refused before anything is signed (tool error reaches the model)", async () => {
  const s = await testSigner();
  const tools = blockchainIQTools({ account: s, fetchImpl: mockFetch(1000000) });
  await assert.rejects(() => tools.blockchainiq_market_brief.execute({}, { toolCallId: "x", messages: [] }));
  assert.equal(s.signed, 0);
});

test("pretrade tool returns a verdict and two settlements", async () => {
  const s = await testSigner();
  const tools = blockchainIQTools({ account: s, fetchImpl: mockFetch(10000, { bodies: bodiesWith([]) }) });
  const out = await tools.blockchainiq_pretrade_check.execute({}, { toolCallId: "x", messages: [] });
  assert.equal(out.verdict, "go");
  assert.equal(out.settlements.length, 2);
});

function swapTool(log) {
  return tool({ description: "Swap tokens", inputSchema: z.object({ amount: z.number() }), execute: async ({ amount }) => { log.push(amount); return { filled: amount }; } });
}

test("gateTool blocks the inner tool on hold (CPI in ~6h) and never executes it", async () => {
  const log = [];
  const e = soon(6);
  const gated = gateTool(swapTool(log), { account: await testSigner(), fetchImpl: mockFetch(10000, { bodies: bodiesWith([{ ...e, title: "US CPI", importance: 3 }]) }) });
  const out = await gated.execute({ amount: 5 }, { toolCallId: "x", messages: [] });
  assert.equal(out.blocked, true);
  assert.equal(out.verdict, "hold");
  assert.deepEqual(log, []);
});

test("gateTool runs the inner tool when the calendar is clear", async () => {
  const log = [];
  const gated = gateTool(swapTool(log), { account: await testSigner(), fetchImpl: mockFetch(10000, { bodies: bodiesWith([]) }) });
  const out = await gated.execute({ amount: 5 }, { toolCallId: "x", messages: [] });
  assert.equal(out.blocked, false);
  assert.deepEqual(out.result, { filled: 5 });
  assert.deepEqual(log, [5]);
  assert.match(gated.description, /Gated/);
});

test("gateTool can also block on caution", async () => {
  const log = [];
  const e = soon(60);
  const gated = gateTool(swapTool(log), { blockOn: ["hold", "caution"], account: await testSigner(), fetchImpl: mockFetch(10000, { bodies: bodiesWith([{ ...e, title: "PPI", importance: 3 }]) }) });
  const out = await gated.execute({ amount: 1 }, { toolCallId: "x", messages: [] });
  assert.equal(out.verdict, "caution");
  assert.equal(out.blocked, true);
});
