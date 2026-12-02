# blockchainiq-x402-ai-sdk

[Vercel AI SDK](https://ai-sdk.dev) tools for [Blockchain IQ](https://www.blockchainiq.co/agents)'s pay-per-call crypto data API, plus `gateTool()`: wrap any trading tool so it only runs after a **pre-trade risk check** clears. No account or API key. Each call is paid in USDC on Base with [x402](https://x402.org), signed gaslessly (EIP-3009) by your key.

Built for the Blockchain IQ Happy Holidays Build Contest, **Vercel AI SDK** slot.

## Tools

| tool | price | returns |
|---|---|---|
| `blockchainiq_market_brief` | $0.01 | BTC/ETH/SOL/XRP price and 24h/7d/30d moves, events in the next 48h, risk flags |
| `blockchainiq_event_risk` (`days?`, `minImportance?`) | $0.05 | US data releases, FOMC/ECB/BoJ decisions, Treasury auctions, crypto and regulatory milestones, with official sources |
| `blockchainiq_pretrade_check` (`days?`) | $0.06 | `{ verdict, reasons, nextTopEvent, settlements }` from the two calls above |

### The gate (`src/risk.js`, pure and unit-tested)

- `hold`: a top-importance (3) event within 24h, or two or more within 48h (CPI, jobs, FOMC...)
- `caution`: a top-importance event within 72h, any Blockchain IQ risk flag, or a move of 8%+ in 24h / 20%+ in 7d on a tracked coin
- `go`: none of the above

Event times are US Eastern and are converted to UTC with DST handled. It is data, not investment advice.

## Install

```bash
git clone https://github.com/astra-tc/blockchainiq-x402-ai-sdk && cd blockchainiq-x402-ai-sdk
npm install
npm test        # offline: mock x402 server, throwaway key, a MockLanguageModelV3 driving generateText
```

## Use

```js
import { generateText, stepCountIs, tool } from "ai";
import { z } from "zod";
import { blockchainIQTools, gateTool } from "./src/index.js";

const swap = tool({ description: "Swap tokens", inputSchema: z.object({ amount: z.number() }), execute: doSwap });

const { text } = await generateText({
  model,                                   // any AI SDK model
  tools: {
    ...blockchainIQTools({ privateKey: process.env.AGENT_PRIVATE_KEY, maxPerCall: 0.05 }),
    swap: gateTool(swap, { privateKey: process.env.AGENT_PRIVATE_KEY }),   // refuses on "hold"
  },
  stopWhen: stepCountIs(5),
  prompt: "Swap 5 USDC to SOL if the calendar allows it.",
});
```

`gateTool(inner, { blockOn: ["hold", "caution"], days: 3 })` costs $0.06 per attempt. When it blocks, the model receives `{ blocked: true, verdict, reasons, nextTopEvent }` and `inner.execute` is never called. Pass `account` (a viem account) instead of `privateKey` if you already have one. The key needs a few cents of USDC on Base and no ETH.

## Run the paid call

```bash
AGENT_PRIVATE_KEY=0x... npm run example   # one real pre-trade check, $0.06 USDC on Base
```

Verified run (2 Dec 2026), payer `0x1A7Dc2677391D49FB3001AD5a1aa89A573c9b865`:

- brief, $0.01: [`0xc459ebb11a88694e5ba65a49002116f1ddfc7357eb338be7719c849d876bd5dd`](https://basescan.org/tx/0xc459ebb11a88694e5ba65a49002116f1ddfc7357eb338be7719c849d876bd5dd)
- event-risk, $0.05: [`0xc3d0797f307e8a8d4601c1f982d997e5115136d6cc2cb7081498df39a6cae58b`](https://basescan.org/tx/0xc3d0797f307e8a8d4601c1f982d997e5115136d6cc2cb7081498df39a6cae58b)

Output of that run is in [`live_paid_call.txt`](live_paid_call.txt).

## Safety

- Per-call spend cap (default $0.05) enforced by the x402 client before anything is signed; a test checks an over-cap 402 is refused with zero signatures.
- Only `eip155:8453` `exact` payments are registered. No secret is stored or logged.
- Payment or HTTP failures throw, so the AI SDK reports them to the model as tool errors.

## License

MIT. Market data only, not investment advice. Not affiliated with Blockchain IQ.
