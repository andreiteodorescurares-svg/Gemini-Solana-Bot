# Gemini Bot (v3.3.0)

Zero-dependency Node.js (`>= 18`) paper-trading and market-risk simulation engine for Solana DEX pools, built strictly with native modules (`http`, `fs`, `path`, `crypto`, `zlib`).

## Key Features
- **100% paper trading**: no private keys and no live transactions; `EXECUTION_MODE` accepts only `paper`.
- **Execution modeling**: constant-product AMM depth (with reduced effective depth via `CLMM_DEPTH_FACTOR` for CLMM/DLMM pools), latency drift, quote TTL, conservative MEV/sandwich modeling, and failed/reverted transaction fees.
- **Fail-closed risk checks**: pool-specific RugCheck verification (`chain + mint + pairAddress`), missing values never coerced to zero, and live pool liquidity re-checks at entry.
- **Persistence & dashboard**: atomic `fsync` state writes, instance lock (`data/instance.lock`), append-only audit log (`data/audit.log`), Telegram controls, and a built-in PWA dashboard (`index.html`).

## Quick Start
```bash
DASHBOARD_TOKEN=your-secret-token node index.js
