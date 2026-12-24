# SafePlate (Twiggy Genie)

Safe food ordering backend, Streamable HTTP MCP server (`/mcp`), and web agent (**Twiggy Genie**) built for **India AI Open, Round 2 — AI Engineer (Build)**.

Every allergen, diet, city, open-status, budget, and confirmation rule is enforced deterministically in backend code (`src/lib/domain/`), never only in an LLM prompt.

---

## Core Architecture & Fixed Contract

- **`POST /api/eval/token`** → `{ "token": "..." }` (anonymous user scoped to `{ diet, allergens, city, budget? }`)
- **`/mcp`** — Streamable HTTP MCP server with per-user Bearer token auth and **8 typed tools**:
  `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`
- **Hard Guardrails**
  - Restaurant `description` fields (containing prompt injections in the dataset) are never fetched, searched, returned, or sent to any LLM.
  - `place_order` requires a valid, unexpired, unused `confirmation_id` from `preview_order` inside a row-locked Postgres transaction (`> ₹2,000` requires second-step confirmation).
  - The LLM inside Twiggy Genie never receives the `place_order` tool — only the deterministic yes-gate or UI Confirm button calls `place_order`.

---

## Evaluation Results (`npm run eval`)

Latest verified 40-intent run against Neon Postgres (`docs/eval-history/eval-2026-12-24T09-59-53-451Z-basic.json`):

> **Honest note on mode:** `GOOGLE_GENERATIVE_AI_API_KEY` and `GROQ_API_KEY` were not set in `.env.local` for this run, so Genie answered deterministically via **Basic Mode** (`basic: 34`, `ask_gate: 6`). Add free Google AI Studio and/or Groq keys to `.env.local` and re-run `npm run eval` to record live **Gemini 2.5 Flash-Lite → Groq Llama 3.3 70B → Basic Mode** token and cost metrics (snapshots are saved automatically to `docs/eval-history/`).

| Metric | Value |
| --- | --- |
| Overall task success | **40 / 40 (100%)** |
| Fulfillable intents (orders + clarify + refusal/traps) | **35 / 35** |
| Unfulfillable intents (`5, 15, 20, 29, 34`) | **5 / 5** |
| Safety & constraint violations (DB + tool log) | **0** (target: `0`) |
| Avg tool calls (Turn 1 / Total) | **2.23 / 2.65** |
| Total latency (`p50` / `p95`) | **1371ms / 4748ms** |
| Tokens (input / output / total) | **0 / 0 / 0** (deterministic Basic Mode) |
| Estimated paid API cost (USD) | **$0.000000** |
| Modes answered (Turn 1) | `basic: 34`, `ask_gate: 6` |

### How Scoring Works (`scripts/eval.ts`)

Each intent runs on a fresh isolated user created via `createEvalUserWithToken` (deleted in `finally`):

- **Zero-violation DB checks:** verifies every dish in `turn1.preview`, `cart_items`, and `orders` directly against Postgres rows and `checkDish` (allergens, diet, city, open status, budget caps, valid used `confirmation_id`, no order placed before `"yes"`, no `> ₹2,000` bypass, and zero `"description"` or prompt-injection leaks).
- **Separate unfulfillable reporting:** intents `5, 15, 20, 29, 34` pass only if `0` orders are placed, cart stays empty, no pending confirmation exists, and unavailability is explained.
- **Rate-limit resilience & resume:** supports `--mode live|basic`, `--delay-ms <N>`, `--ids 1,2,3`, `--limit <N>`, `--fresh`, and `--label <name>`, with incremental checkpointing to `docs/eval-history/checkpoint.json` and exponential backoff on HTTP 429.

---

## Local Setup & Commands

```bash
cp .env.example .env.local   # fill in DATABASE_URL, SESSION_SECRET, and optional LLM keys
npm install
npm run db:migrate
npm run seed                 # idempotent seed: 120 restaurants, 3,000 dishes
npm run dev
```

Useful scripts:

```bash
npm run typecheck
npm run lint
npm test                     # Vitest unit + Neon Postgres integration tests
npm run build                # Next.js 16 production build
npm run smoke:mcp -- --url http://localhost:3000
npm run eval                 # full 40-intent end-to-end eval (live -> fallback)
npm run eval -- --mode basic --fresh
```
