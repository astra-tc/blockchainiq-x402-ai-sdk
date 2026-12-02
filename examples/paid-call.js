// One real paid pre-trade check ($0.06 USDC on Base) through the AI SDK tool, then a gated swap that is only simulated.
//   AGENT_PRIVATE_KEY=0x... npm run example
import { tool } from "ai";
import { z } from "zod";
import { blockchainIQTools, gateTool } from "../src/index.js";

const privateKey = process.env.AGENT_PRIVATE_KEY;
if (!privateKey) { console.error("set AGENT_PRIVATE_KEY (a Base key holding >= $0.10 USDC)"); process.exit(1); }

const tools = blockchainIQTools({ privateKey, maxPerCall: 0.05 });
const out = await tools.blockchainiq_pretrade_check.execute({ days: 3 }, { toolCallId: "example", messages: [] });
console.log(JSON.stringify(out, null, 2));
for (const s of out.settlements) console.log("settlement tx:", s.transaction);

if (process.env.GATE_DEMO) { // costs another $0.06
  const swap = tool({ description: "Swap (simulated)", inputSchema: z.object({ amount: z.number() }), execute: async ({ amount }) => ({ simulatedFill: amount }) });
  const gated = gateTool(swap, { privateKey });
  console.log(JSON.stringify(await gated.execute({ amount: 1 }, { toolCallId: "g", messages: [] }), null, 2));
}
