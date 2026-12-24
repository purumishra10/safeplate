# Twiggy MCP Server Setup Guide

SafePlate exposes a stateless **Streamable HTTP** MCP server at `/mcp` powered by `@modelcontextprotocol/server` **2.6.0**. It accepts both modern (`2026-07-28`) and legacy (`2025-era`) stateless Streamable HTTP clients.

## 1. Get a Per-User Bearer Token

Option A — **From the web app**: Sign in (or use a demo persona on `/login`), open `/profile`, and click **Generate MCP Bearer Token**.

Option B — **Anonymous eval token**:
```bash
curl -X POST https://YOUR_APP_URL/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

The endpoint returns `{"token":"sp_..."}`. Only a SHA-256 hash is stored in Postgres (`api_tokens`).

> Session cookies are intentionally ignored on `/mcp`. Always send `Authorization: Bearer <TOKEN>`.

## 2. Connect Your Client

### Cursor / Native Streamable HTTP Clients
Add to `.cursor/mcp.json` (or your client's MCP config):
```json
{
  "mcpServers": {
    "twiggy": {
      "url": "https://YOUR_APP_URL/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_MCP_TOKEN"
      }
    }
  }
}
```

### Claude Desktop (via `mcp-remote`)
```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://YOUR_APP_URL/mcp",
        "--header",
        "Authorization: Bearer YOUR_MCP_TOKEN"
      ]
    }
  }
}
```

### MCP Inspector
```bash
npx -y @modelcontextprotocol/inspector
```
- **Transport Type**: `Streamable HTTP`
- **URL**: `https://YOUR_APP_URL/mcp`
- **Authentication / Header**: `Authorization: Bearer YOUR_MCP_TOKEN`

CORS (`OPTIONS`, `Access-Control-Expose-Headers: mcp-session-id, mcp-protocol-version`) is enabled on `/mcp` so browser-based Inspector connections work directly.

## 3. Run the End-to-End Smoke Script

Against local dev/prod:
```bash
npm run smoke:mcp -- --url http://localhost:3000
```

Against your live Vercel URL:
```bash
npm run smoke:mcp -- --url https://YOUR_APP_URL
```

The smoke script verifies: `401` without auth → `POST /api/eval/token` → exact 8 tools → `search_restaurants` → `get_menu(R001)` → `add_to_cart(D0001)` → `view_cart` → `preview_order` → fake `place_order` rejected → valid `place_order` → `track_order` → `cancel_order`, plus zero `description` leaks.

## 4. Exposed Tools (Exact 8)

| Tool | Annotations | Purpose |
| --- | --- | --- |
| `search_restaurants` | read-only | Filter open restaurants & safe dishes in user's city (never searches or returns `description`). |
| `get_menu` | read-only | Full menu with `allowed` and `blocked_reasons` per dish (no `description`). |
| `add_to_cart` | mutates cart | Add/update/remove (`mode: "set", quantity: 0`) by exact `dish_id`. |
| `view_cart` | read-only | View cart items, total, ETA, version, and hash. |
| `preview_order` | creates ticket | Re-runs guards, checks budget, returns `safety_receipt` and 10-minute single-use `confirmation_id`. |
| `place_order` | destructive | Requires valid `confirmation_id`; totals > ₹2,000 require a second call with `confirm_high_value: true`. |
| `track_order` | read-only | Status timeline & ETA (defaults to user's latest order). |
| `cancel_order` | destructive | Allowed only in `PLACED` or `ACCEPTED`. |

## 5. Error Format

Failures set `isError: true` and return unified JSON in `content[0].text` (omitting `structuredContent` so strict schema validators accept errors cleanly):

```json
{
  "error": {
    "code": "ALLERGEN_BLOCKED | DIET_VIOLATION | RESTAURANT_CLOSED | CART_CONFLICT | BUDGET_EXCEEDED | CONFIRMATION_INVALID | HIGH_VALUE_CONFIRMATION_REQUIRED | NOT_CANCELLABLE | NOT_FOUND | VALIDATION | UNAUTHORIZED",
    "message": "Human-readable explanation",
    "details": {}
  }
}
```
