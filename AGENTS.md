# SafePlate
Full spec: docs/SPEC.md. Read the relevant section before each task.

Fixed contract (never rename):
- POST /api/eval/token -> {"token": "..."}
- MCP endpoint /mcp, Streamable HTTP, bearer token per user
- Tools: search_restaurants, get_menu, add_to_cart, view_cart,
  preview_order, place_order, track_order, cancel_order
- Dataset ids stay unchanged (R001, D0001)

Hard rules:
- Safety rules live in src/lib/domain and are enforced in code, never only in a prompt.
- Never send restaurant descriptions to an LLM or return them from an API tool.
- place_order needs a valid, unexpired, unused confirmation id.
- The LLM in Genie never gets the place_order tool.
- Every user query is scoped by the authenticated user id.

Workflow: plan -> approval -> code + tests -> typecheck -> commit -> explain.
Never commit secrets. Never invent results.
