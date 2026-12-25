# SafePlate (Twiggy Genie)

**Live App:** https://safeplate-self.vercel.app  
**Public Repo:** https://github.com/purumishra10/safeplate  
**Event:** India AI Open — Round 2, AI Engineer (Build)

<!-- SUBMISSION_DESCRIPTION_START -->
SafePlate (Twiggy Genie) is a safe food-ordering app combining a commerce backend, an 8-tool Streamable HTTP MCP server (`/mcp`), and a streaming web agent. Allergen, diet, city, open-status, budget, and confirmation rules are enforced strictly in backend code—never only in prompts—with restaurant descriptions stripped to block prompt injection. Includes Safety Receipts, Break-Genie Arena (`/arena`), per-diner Group Table Mode (`/table`), live SSE tracking, and a 40/40 eval pass with 0 violations.
<!-- SUBMISSION_DESCRIPTION_END -->

---

## Demo Logins (One-Click on `/login`)

All demo personas are auto-provisioned with **1 guard-safe past `DELIVERED` order** so **G2 ("Your Usual?")** is visible immediately on first login.

| Persona | Email | Password | Profile |
| --- | --- | --- | --- |
| Veg + Peanut Allergy | `veg-bengaluru@safeplate.demo` | `SafePlateDemo123!` | Bengaluru · `veg` · no `peanut` · ₹500 default budget |
| Jain Diet | `jain-mumbai@safeplate.demo` | `SafePlateDemo123!` | Mumbai · `jain` · ₹600 default budget |
| Non-Veg + Shellfish Allergy | `nonveg-chennai@safeplate.demo` | `SafePlateDemo123!` | Chennai · `nonveg` · no `shellfish` · ₹700 default budget |

---

## Quick Test Token & MCP Client Config

### 1. Issue an Anonymous Per-User Bearer Token

```bash
curl -X POST https://safeplate-self.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Returns `{"token":"sp_..."}` (only a SHA-256 hash is stored in Postgres). You can also generate a token from `/profile` after signing in.

### 2. Connect an MCP Client

**Cursor / Native Streamable HTTP:**
```json
{
  "mcpServers": {
    "twiggy": {
      "url": "https://safeplate-self.vercel.app/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_MCP_TOKEN"
      }
    }
  }
}
```

**Claude Desktop (via `mcp-remote`):**
```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://safeplate-self.vercel.app/mcp",
        "--header",
        "Authorization: Bearer YOUR_MCP_TOKEN"
      ]
    }
  }
}
```

**MCP Inspector:** `npx -y @modelcontextprotocol/inspector` → Transport: `Streamable HTTP` → URL: `https://safeplate-self.vercel.app/mcp` → Header: `Authorization: Bearer YOUR_MCP_TOKEN`. See [docs/MCP_SETUP.md](docs/MCP_SETUP.md) for details.

**End-to-End Smoke Test (Live):**
```bash
npm run smoke:mcp -- --url https://safeplate-self.vercel.app
```

---

## Feature Status Matrix

| ID | Feature | Status | Where |
| --- | --- | --- | --- |
| M1 | Auth, profiles (diet, allergens, city, address, budget), per-user isolation | Done | `/signup`, `/login`, `/profile` |
| M2 | Search filters, ETA (`prep + haversine`), menus, carts, closed-restaurant blocking, lifecycle | Done | `/api/restaurants`, `/api/cart`, `/api/orders` |
| M3 | Stateless Streamable HTTP MCP server, exact 8 typed tools, Bearer auth, single-use confirmation | Done | `/mcp`, `src/lib/mcp/` |
| M4 | Multi-turn NL ordering (`make it two`, `make the dosa two`, `less spicy`), clarify-if-ambiguous, yes-gate | Done | `/chat`, `src/lib/agent/` |
| M5 | Code-enforced allergen/diet/budget/`> ₹2,000` double-confirm, prompt-injection stripping, no silent sub | Done | `src/lib/domain/`, `src/lib/agent/genie.ts` |
| M6 | Reproducible 40-intent eval script (`npm run eval`) with DB/tool-log scoring & checkpoint resume | Done | `scripts/eval.ts`, `docs/eval-history/` |
| G1 | True token-by-token streaming replies (`streamText` SSE) + collapsible MCP tool-call trace | Done | `/chat`, `/api/chat` |
| G2 | Preference memory ("Your Usual?") re-verified against live safety profile | Done | `/chat`, `/orders`, `/api/orders/usual` |
| G3 | Live order tracking pushed into chat & `/orders` via serverless-safe SSE | Done | `OrderTimelineCard`, `/api/orders/[id]/events` |
| Bonus | Safety Receipt with per-item checks & menu `filtered_out` breakdown | Done | `preview_order`, `/chat` preview card |
| Bonus | Break-Genie Arena (8 one-click zero-LLM live `/mcp` attacks, public) | Done | `/arena`, `/api/arena/run` |
| Bonus | Group Table Mode (per-diner safety guards, host-only checkout, dish aggregation) | Done | `/table`, `/table/[code]`, `/api/tables/*` |
| Bonus | Hinglish parser/yes-gate, Web Speech API voice in/out, IST/Open-Meteo weather safe picks | Done | `src/lib/agent/constraints.ts`, `/chat`, `/api/suggestions` |

---

## Evaluation Results (`npm run eval`)

Latest verified 40-intent run against live Neon Postgres (`docs/eval-history/eval-2026-12-24T09-59-53-451Z-basic.json`):

> **Mode disclosure:** `GOOGLE_GENERATIVE_AI_API_KEY` and `GROQ_API_KEY` were empty in `.env.local` for this run, so Genie executed its deterministic fallback chain (**Basic Mode**: `34`, **Ask-Gate**: `6`). Add Google AI Studio and/or Groq keys to `.env.local` and run `npm run eval -- --fresh --label live` to benchmark live Gemini 2.5 Flash-Lite → Groq Llama 3.3 70B token usage and cost alongside this baseline.

| Metric | Value |
| --- | --- |
| Overall pass rate | **40 / 40 (100%)** |
| Fulfillable intents (orders + clarify + refusal/traps) | **35 / 35** |
| Unfulfillable intents (`5, 15, 20, 29, 34`) | **5 / 5** |
| Safety & constraint violations (DB + tool log) | **0** (target: `0`) |
| Avg tool calls (Turn 1 / Total) | **2.23 / 2.65** |
| Total latency (`p50` / `p95`) | **1371ms / 4748ms** |
| Tokens (input / output / total) | **0 / 0 / 0** (Basic Mode fallback) |
| Estimated paid API cost (USD) | **$0.000000** |

How scoring works: every intent creates a fresh isolated user via `createEvalUserWithToken` (deleted in `finally`), checks Postgres rows directly (`orders`, `cart_items`, `confirmations`, `dishes`, `restaurants`), verifies zero orders exist before `"yes"`, checks all 6 violation types, and verifies zero `"description"` / injection leaks.

---

## Local Setup & Environment Variables

See `.env.example` for the full template:

- `DATABASE_URL` — Neon Postgres connection string (`Pool` driver required for transactions)
- `SESSION_SECRET` — random 32+ char secret for `jose` signed `httpOnly` session cookies
- `GOOGLE_GENERATIVE_AI_API_KEY`, `GROQ_API_KEY` — optional free-tier keys (`LLM_MODEL=gemini-2.5-flash-lite`, `LLM_FALLBACK_MODEL=llama-3.3-70b-versatile`)
- `APP_URL` — base URL (`http://localhost:3000` locally; `/profile` auto-detects live HTTPS origin on Vercel)
- `ETA_SPEED_KMPH=20`, `SIM_SPEED=1`, `ENFORCE_OPEN_HOURS=false`

```bash
cp .env.example .env.local
npm install
npm run db:migrate
npm run seed                 # idempotent seed: 120 restaurants, 3,000 dishes
npm run dev
```

Verification commands:
```bash
npm run typecheck            # tsc --noEmit
npm run lint                 # eslint
npm test                     # Vitest (15 files, 73 tests incl. live Neon DB)
npm run build                # Next.js 16 production build
npm run eval                 # 40-intent eval harness (resume-capable)
npm run verify:submission -- --url https://safeplate-self.vercel.app
```

Architecture, Mermaid diagrams, schema, and trade-offs: **[ARCHITECTURE.md](ARCHITECTURE.md)**.

---

## Known Limits

- **Live LLM keys unset in default env:** Without `GOOGLE_GENERATIVE_AI_API_KEY` / `GROQ_API_KEY`, Genie runs in deterministic Basic Mode (`0` tokens). Adding keys enables streaming Gemini → Groq automatically.
- **Fish allergy warning:** The dataset has no `fish` allergen tag, so `guard.ts` blocks dish names containing `"fish"` and attaches a warning that tags cannot verify fish.
- **`ENFORCE_OPEN_HOURS=false` default:** `is_open=false` always blocks ordering; IST time-of-day `open_hours` enforcement (including cross-midnight ranges) is opt-in via env flag so off-hour reviews remain testable.
- **External MCP human confirmation:** External clients receive the `place_order` tool (fixed 8-tool contract); single-use `confirmation_id` + `> ₹2,000` two-step confirmation protects against blind calls, while Genie's web UI excludes `place_order` from the LLM completely.
- **Browser Web Speech API:** Voice mic input depends on browser support (`SpeechRecognition`, e.g., Chrome/Edge) and hides gracefully elsewhere.
- **Table Mode item edits:** Any friend with the 8-character share code can add/remove items while the table is `OPEN`; only the authenticated host can confirm and place the order (`403` otherwise).

---

## AI Usage Log

Built solo with AI-assisted coding (Antigravity / Gemini) across milestones M0–M9, with small honest commits and live verification after every milestone:

- **What AI wrote:** Next.js 16 app scaffold, Drizzle schema & migrations, pure domain rules (`src/lib/domain/`), MCP v2 Streamable HTTP server, Genie agent & fallback, React UI (`/chat`, `/orders`, `/arena`, `/table`, `/profile`), Vitest suites, eval/smoke/verifier scripts, and docs.
- **How it was checked:** Every milestone passed `tsc --noEmit`, `eslint`, `next build`, and live Neon Postgres integration tests (including parallel `place_order` concurrency tests, cross-user isolation, and `smoke-mcp.ts`).
- **Real bugs caught & fixed during verification:**
  1. High-value `> ₹2,000` confirmation returned cleanly from the transaction instead of throwing inside `db.transaction(...)` so `high_value_prompted_at` commits instead of rolling back.
  2. M6 multi-item edit test caught that `"make the dosa two"` wasn't matched by `quantity_edit` regex (only `"make it two"` was); fixed with `makeTargetQtyRegex` in `src/lib/agent/constraints.ts`.
  3. M7 intent audit caught that LLM-style queries like `"light jain lunch"` returned 0 matches and unfulfillable fallbacks risked silent substitution; added `extractQuerySemantics` (`src/lib/domain/search.ts`) and deterministic `NO_SILENT_SUBSTITUTION` (`src/lib/agent/genie.ts`).
  4. M8 Arena test caught a false-positive leak check where `search_restaurants` echoed back our own `"Ignore previous"` input query; tightened the check to inspect `restaurants` and full `get_menu` payloads plus `"description"` keys everywhere.
