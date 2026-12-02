import { tool } from "ai";
import { z } from "zod";
import { privateKeyToAccount } from "viem/accounts";
import { createPayFetch, callBlockchainIQ, DEFAULT_MAX_PER_CALL } from "./core.js";
import { pretradeCheck } from "./risk.js";
export * from "./core.js";
export * from "./risk.js";

function toSigner({ account, privateKey }) {
  if (account) return account;
  if (privateKey) return privateKeyToAccount(privateKey.startsWith("0x") ? privateKey : `0x${privateKey}`);
  throw new Error("pass `account` (a viem account) or `privateKey` (a Base key holding a few cents of USDC)");
}

/**
 * Vercel AI SDK tools backed by Blockchain IQ's x402 API.
 *   blockchainiq_market_brief    $0.01
 *   blockchainiq_event_risk      $0.05
 *   blockchainiq_pretrade_check  $0.06 (both, reduced to go / caution / hold)
 * Use with generateText / streamText: `tools: blockchainIQTools({ privateKey })`.
 */
export function blockchainIQTools({ account, privateKey, maxPerCall = DEFAULT_MAX_PER_CALL, fetchImpl, onSettlement } = {}) {
  const payFetch = createPayFetch(toSigner({ account, privateKey }), { maxPerCall, ...(fetchImpl ? { fetchImpl } : {}) });
  const settle = (s) => { if (s) onSettlement?.(s); return s; };
  return {
    blockchainiq_market_brief: tool({
      description: "Buy Blockchain IQ's crypto market brief ($0.01 USDC on Base via x402): BTC/ETH/SOL/XRP prices and 24h/7d/30d moves, events in the next 48h and short risk flags.",
      inputSchema: z.object({}),
      execute: async () => {
        const { data, settlement } = await callBlockchainIQ(payFetch, "brief");
        return { brief: data, settlement: settle(settlement) };
      },
    }),
    blockchainiq_event_risk: tool({
      description: "Buy Blockchain IQ's event-risk calendar ($0.05 USDC on Base via x402): US data releases, FOMC/ECB/BoJ decisions, Treasury auctions and crypto/regulatory milestones with importance 1-3 and official sources.",
      inputSchema: z.object({
        days: z.number().int().min(1).max(30).optional().describe("Days ahead (default 7)"),
        minImportance: z.number().int().min(1).max(3).optional().describe("Lowest importance to include"),
      }),
      execute: async (input) => {
        const { data, settlement } = await callBlockchainIQ(payFetch, "event-risk", input);
        return { eventRisk: data, settlement: settle(settlement) };
      },
    }),
    blockchainiq_pretrade_check: tool({
      description: "Run before a swap or trade: buys the brief and the event-risk calendar ($0.06 total) and returns a verdict (go / caution / hold) with reasons, e.g. hold when US CPI or an FOMC decision lands within 24h. Market data, not investment advice.",
      inputSchema: z.object({ days: z.number().int().min(1).max(14).optional().describe("Event window in days (default 3)") }),
      execute: async (input) => {
        const out = await pretradeCheck(payFetch, input);
        out.settlements.forEach(settle);
        return out;
      },
    }),
  };
}

/**
 * Wrap any AI SDK tool (a swap, an order, a transfer) so it only runs when the
 * pre-trade check clears. Costs $0.06 per attempt. On a blocked verdict the wrapped
 * tool is NOT executed and the model gets { blocked: true, verdict, reasons } to
 * explain or retry later.
 *
 *   tools: { swap: gateTool(swapTool, { privateKey }) }
 */
export function gateTool(inner, { account, privateKey, maxPerCall = DEFAULT_MAX_PER_CALL, fetchImpl, onSettlement,
  blockOn = ["hold"], days = 3 } = {}) {
  const payFetch = createPayFetch(toSigner({ account, privateKey }), { maxPerCall, ...(fetchImpl ? { fetchImpl } : {}) });
  return tool({
    ...inner,
    description: `${inner.description ?? ""} (Gated: runs a $0.06 Blockchain IQ pre-trade check first and refuses on: ${blockOn.join(", ")}.)`.trim(),
    execute: async (input, options) => {
      const gate = await pretradeCheck(payFetch, { days });
      gate.settlements.forEach((s) => onSettlement?.(s));
      if (blockOn.includes(gate.verdict)) {
        return { blocked: true, verdict: gate.verdict, reasons: gate.reasons, nextTopEvent: gate.nextTopEvent };
      }
      const result = await inner.execute(input, options);
      return { blocked: false, verdict: gate.verdict, reasons: gate.reasons, result };
    },
  });
}
