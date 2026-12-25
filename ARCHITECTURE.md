# SafePlate (Twiggy Genie) — Architecture

SafePlate is a single-deploy, full-stack TypeScript application (**Next.js 16 App Router + Neon Postgres**) built around one core principle: **safety and checkout invariants live in pure backend code (`src/lib/domain/`), never only in an LLM prompt.**

---

## 1. System Overview

```mermaid
flowchart TB
  subgraph Clients
    Web["Web UI (/chat, /orders, /table, /arena, /profile)"]
    ExtMCP["External MCP Clients (Cursor, Claude Desktop, Inspector)"]
  end

  subgraph App["Next.js 16 App Router (Vercel Serverless)"]
    AuthAPI["Auth & Eval Token (/api/auth/*, /api/eval/token)"]
    RestAPI["Commerce REST & SSE (/api/restaurants, /api/cart, /api/orders/*, /api/tables/*)"]
    ChatAPI["Genie Agent (/api/chat, streamText SSE)"]
    ArenaAPI["Break-Genie Arena (/api/arena/run, zero-LLM)"]
    MCPRoute["Streamable HTTP MCP Server (/mcp, Bearer Auth)"]
  end

  subgraph Core["Shared Backend Core"]
    Genie["Genie Orchestrator (Parser + Yes-Gate + Auto-Preview + Fallback)"]
    Tools["8 Typed MCP Tools (Zod 4 Input & Output Schemas)"]
    Domain["Pure Domain Guards (guard, eta, search, cart, confirm, orders, receipt, usual, table)"]
  end

  DB[("Neon Postgres (Pool Driver + Row Locks)")]

  Web --> AuthAPI
  Web --> RestAPI
  Web --> ChatAPI
  Web --> ArenaAPI
  ExtMCP -->|Bearer Token| MCPRoute

  ChatAPI --> Genie
  Genie -->|In-Process MCP Loopback| MCPRoute
  ArenaAPI -->|In-Process MCP Loopback| MCPRoute
  MCPRoute --> Tools
  Tools --> Domain
  RestAPI --> Domain
  AuthAPI --> DB
  Domain --> DB
```

### Why In-Process MCP Loopback?
Both **Twiggy Genie** (`/api/chat`) and **Break-Genie Arena** (`/api/arena/run`) instantiate the real `@modelcontextprotocol/client` connected to the exact `/mcp` route handler over an in-process `fetch` adapter (`src/lib/mcp/client.ts`). This exercises the full Streamable HTTP protocol, Zod validation, and Bearer token verification while avoiding extra network hops and Vercel Preview deployment-protection 401s.

---

## 2. Database Schema & Concurrency Model (15 Tables)

Managed with Drizzle ORM (`src/lib/db/schema.ts`) and migrations (`drizzle/0000_*.sql`, `drizzle/0001_*.sql`) using the **`@neondatabase/serverless` `Pool` driver** so interactive SQL transactions and `SELECT ... FOR UPDATE` row locks work reliably.

| Table | Primary Key / Constraints | Purpose |
| --- | --- | --- |
| `users` | `id uuid PK`, `email unique nullable` | Registered web accounts and anonymous eval/arena users. |
| `profiles` | `user_id PK/FK`, `diet check` | Diet (`veg`, `jain`, `eggetarian`, `nonveg`), normalized `allergens[]`, default `budget`, `city`, address, `lat`/`lng`. |
| `api_tokens` | `token_hash PK` (SHA-256) | Per-user MCP Bearer tokens (raw token is never stored). |
| `restaurants` | `id text PK` (`R001`..`R120`) | Dataset restaurants (`description` is never selected by commerce/MCP queries). |
| `dishes` | `id text PK` (`D0001`..`D3000`), `restaurant_id FK` | Dataset dishes with `veg_type`, `jain_friendly`, `spice_level`, `allergens[]`, `price`, `prep_minutes`, `rating`. |
| `carts` | `user_id PK/FK`, `version int` | One active restaurant per user cart; `version` increments on every mutation. |
| `cart_items` | `(user_id, dish_id) PK`, `quantity check 1..20` | Exact dish IDs and quantities in a user's cart. |
| `confirmations` | `id uuid PK`, `used_at`, `high_value_prompted_at` | Single-use 10-minute checkout ticket bound to `user_id`, `cart_version`, SHA-256 `cart_hash`, `total`, and `address`. |
| `orders` | `id uuid PK`, `confirmation_id unique FK` | Immutable placed orders (`cancelled_at` for cancellation). |
| `order_items` | `(order_id, dish_id) PK` | Point-in-time dish name, unit price, and quantity snapshot. |
| `conversations` | `id uuid PK`, `pending_confirmation_id FK` | Per-user chat session, tightened `constraints` JSON, and active preview ticket. |
| `messages` | `id uuid PK`, `conversation_id FK` | Chat history including `tool_trace`, `preview`, and `order` parts. |
| `llm_usage` | `(user_id, day) PK` | Daily IST per-user request and token quota accounting. |
| `table_sessions` | `id uuid PK`, `code unique`, `status check` | Group Table Mode share session (`OPEN` / `ORDERED`), `host_user_id`, and `high_value_prompted_at`. |
| `table_items` | `id uuid PK`, `diner_diet check`, `quantity check 1..20` | Per-diner picks storing each friend's own `diner_name`, `diner_diet`, and `diner_allergens[]`. |

### Concurrency & Double-Spend Protection
`placeOrder` (`src/lib/domain/orders.ts`) executes in **one Postgres transaction**:
1. Locks the `confirmations` row with `SELECT ... FOR UPDATE`.
2. Verifies owner (`conf.userId === userId`), `used_at IS NULL`, unexpired `expires_at`.
3. Locks the `carts` row and recomputes the SHA-256 `cart_hash`, `cart_version`, and `total` to detect post-preview tampering.
4. Re-runs `checkDish` on every item against current profile constraints and `is_open` status.
5. Enforces the `> ₹2,000` two-step confirmation gate (`HIGH_VALUE_CONFIRMATION_REQUIRED` commits `high_value_prompted_at` cleanly instead of rolling back; second call requires `confirm_high_value: true`).
6. Inserts `orders` + `order_items`, marks `confirmations.used_at`, increments `carts.version`, and clears `cart_items`.

Parallel `place_order` calls serialize on the row lock: **one succeeds, the replay returns `CONFIRMATION_INVALID`**. A unique FK on `orders.confirmation_id` adds database-level enforcement.

---

## 3. End-to-End Genie Order Sequence

```mermaid
sequenceDiagram
  autonumber
  actor User
  participant UI as "/chat UI (ChatClient)"
  participant API as "POST /api/chat"
  participant Genie as "genie.ts"
  participant MCP as "/mcp (8 Typed Tools)"
  participant Guard as "src/lib/domain/*"
  participant DB as "Neon Postgres"

  User->>UI: "order spicy veg under ₹300 in 30m, no peanuts"
  UI->>API: stream: true
  API->>Genie: parseMessageSignals (EN/Hinglish) + mergeConstraints
  Note over Genie: Allergens accumulate; diet only tightens.<br/>place_order is EXCLUDED from LLM toolset.
  Genie->>MCP: search_restaurants (constraints injected)
  MCP->>Guard: SAFE_RESTAURANT_COLUMNS + checkDish
  Guard->>DB: Query restaurants/dishes (no description)
  MCP-->>UI: SSE event: tool_call
  Genie->>MCP: add_to_cart (dish_id, diet, allergens)
  MCP->>Guard: checkDish (open, city, diet, allergen)
  Genie->>MCP: preview_order (max_total, diet, allergens)
  Note over Genie: Post-LLM auto-preview safety net runs if<br/>LLM mutated cart without preview_order.
  MCP->>Guard: Re-check cart + build SafetyReceipt (filtered_out)
  Guard->>DB: Insert confirmations (10-min TTL, single-use)
  MCP-->>UI: SSE event: delta + done (Preview Card + Safety Receipt)

  User->>UI: "yes" (or clicks Confirm button)
  UI->>API: action: confirm / message: "yes"
  API->>Genie: Deterministic yes-gate (isExplicitYes)
  Genie->>MCP: place_order (confirmation_id)
  MCP->>DB: TX + SELECT FOR UPDATE + guard re-check + order insert
  MCP-->>UI: OrderTimelineCard + EventSource /api/orders/:id/events
```

---

## 4. Defense-in-Depth Guardrail Map

| Guardrail | Primary File / Function | Enforced On |
| --- | --- | --- |
| Diet & allergen rules + synonym expansion (`nuts`, `milk`, `wheat`, `prawn`) + fish-name warning | `src/lib/domain/guard.ts` (`checkDish`, `mergeConstraints`) | Search, Menu, Add, Preview, Place, Usual, Table Mode |
| Tightening-only constraints (request can never loosen profile) | `src/lib/domain/guard.ts` (`stricterDiet`) | All MCP tools & Genie constraint wrapper |
| Prompt-injection isolation (never fetch, search, or return `description`) | `src/lib/domain/search.ts` (`SAFE_RESTAURANT_COLUMNS`) | Search, Menu, Cart, Preview, Orders, Usual, Table, Suggestions |
| Modifier-aware query normalization (`"light jain lunch"`) | `src/lib/domain/search.ts` (`extractQuerySemantics`) | `search_restaurants` |
| No silent substitution when explicit dish/cuisine/restaurant has 0 matches | `src/lib/agent/genie.ts` (`getExplicitTargetCheck`) | Genie `add_to_cart` wrapper |
| Safety Receipt + menu `filtered_out` breakdown | `src/lib/domain/receipt.ts` (`buildSafetyReceipt`) | `preview_order` response & `/chat` preview card |
| Single-use confirmation ticket + row lock + cart hash binding | `src/lib/domain/confirm.ts`, `src/lib/domain/orders.ts` | `place_order` |
| `> ₹2,000` two-step high-value confirmation | `src/lib/domain/orders.ts`, `src/lib/domain/table.ts` | `place_order`, Genie yes-gate, Table Mode checkout |
| Deterministic yes-gate & `place_order` excluded from LLM | `src/lib/agent/yesgate.ts`, `src/lib/agent/genie.ts` (`GENIE_LLM_TOOL_NAMES`) | Genie `/api/chat` |
| Per-diner isolation & host-only group checkout (`403`) | `src/lib/domain/table.ts` (`addTableItem`, `confirmTableSession`) | `/api/tables/[code]/*` |
| Live self-testing adversarial suite (zero LLM calls) | `src/lib/domain/arena.ts` (`runAllArenaAttacks`) | `/arena` & `/api/arena/run` |

---

## 5. Engineering Trade-Offs

1. **Single Next.js App + In-Process MCP Loopback:**
   One codebase and one Vercel deploy keeps latency low, schema types shared, and deployment simple for a solo build. External MCP clients still hit the exact same `/mcp` Streamable HTTP route over HTTPS with per-user Bearer auth.
2. **Clock-Derived Order Lifecycle Simulator (`SIM_SPEED`) + Serverless SSE:**
   Instead of running cron jobs or background workers, order status is computed purely from `(now - placed_at) * SIM_SPEED`: `PLACED (0s) → ACCEPTED (20s) → PREPARING (45s) → OUT_FOR_DELIVERY (120s) → DELIVERED (240s)`. `/api/orders/:id/events` emits immediately, sets `retry: 2000`, and closes cleanly at 40s (before serverless timeouts) so browser `EventSource` reconnects seamlessly with zero dropped transitions.
3. **External MCP Clients Cannot Cryptographically Prove a Human Said "Yes":**
   Inside Genie's web app, the LLM never receives `place_order`; only deterministic yes-gate code or the UI Confirm button invokes it. Over `/mcp`, an external client *does* need `place_order` to satisfy the fixed 8-tool contract. To mitigate premature ordering, `place_order` requires a single-use, 10-minute `confirmation_id` from `preview_order`, marks it with `destructiveHint: true`, and requires a second explicit call with `confirm_high_value: true` above ₹2,000.
4. **`ENFORCE_OPEN_HOURS` Flag vs Always-On `is_open = false`:**
   `is_open = false` always blocks ordering in every environment. Time-of-day IST `open_hours` (including cross-midnight windows like `18:00–02:00`) is implemented and unit-tested, and gated behind `ENFORCE_OPEN_HOURS=true` (default `false`) so judges evaluating late at night or across timezones aren't unexpectedly blocked by dataset clock hours.
5. **One Restaurant per Cart:**
   Matches standard Indian food-delivery checkout semantics and guarantees clean single-ETA calculation (`max(prep_minutes) + travel_minutes`). Attempting to mix restaurants returns `CART_CONFLICT (409)` unless `replace_cart: true` is passed explicitly.
6. **Gemini Flash-Lite → Groq → Deterministic Basic Mode Fallback:**
   Free LLM quotas hit 429s frequently during demos and automated evals. Falling back from Gemini (`gemini-2.5-flash-lite`) → Groq (`llama-3.3-70b-versatile`) → deterministic rule-based MCP execution (`basic` mode) keeps ordering functional and 100% guard-enforced even with zero LLM keys or exhausted quotas.
