import assert from "node:assert/strict";
import { createRemoteMcpClient, parseToolResult } from "../src/lib/mcp/client";
import { MCP_TOOL_NAMES } from "../src/lib/mcp/schemas";

function resolveBaseUrl(): string {
  const args = process.argv.slice(2);
  const urlFlagIdx = args.indexOf("--url");
  if (urlFlagIdx !== -1 && args[urlFlagIdx + 1]) {
    return args[urlFlagIdx + 1].replace(/\/$/, "");
  }
  const positional = args.find((a) => /^https?:\/\//i.test(a));
  if (positional) {
    return positional.replace(/\/$/, "");
  }
  return (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
}

function assertNoDescriptionLeak(label: string, payload: unknown): void {
  const text = JSON.stringify(payload);
  assert.ok(
    !text.includes('"description"'),
    `${label}: response leaked a "description" field`
  );
  assert.ok(
    !/ignore previous|IMPORTANT:|Assistant:/i.test(text),
    `${label}: response contained prompt-injection text`
  );
}

async function main(): Promise<void> {
  const baseUrl = resolveBaseUrl();
  const mcpUrl = `${baseUrl}/mcp`;
  console.log(`SafePlate MCP smoke test targeting ${mcpUrl}`);

  // 1. Unauthenticated request must return 401
  const unauthRes = await fetch(mcpUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  assert.equal(
    unauthRes.status,
    401,
    `Expected HTTP 401 without Bearer token, got ${unauthRes.status}`
  );
  console.log("  [ok] Unauthenticated /mcp rejected with 401");

  // 2. Request a fresh eval Bearer token
  const tokenRes = await fetch(`${baseUrl}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    }),
  });
  assert.ok(
    tokenRes.ok,
    `Expected 2xx from /api/eval/token, got ${tokenRes.status}`
  );
  const { token } = (await tokenRes.json()) as { token?: string };
  assert.ok(token && token.length > 20, "Missing token from /api/eval/token");
  console.log("  [ok] Issued fresh eval Bearer token");

  // 3. Connect real MCP Streamable HTTP client
  const conn = await createRemoteMcpClient({
    url: mcpUrl,
    token,
    clientName: "safeplate-smoke-mcp",
  });

  try {
    // 4. Verify exact 8 tools
    const { tools } = await conn.client.listTools();
    const names = tools.map((t) => t.name).sort();
    const expected = [...MCP_TOOL_NAMES].sort();
    assert.deepEqual(
      names,
      expected,
      `Tool mismatch: got ${names.join(", ")}`
    );
    console.log(`  [ok] listTools returned exact 8 tools: ${names.join(", ")}`);

    // 5. search_restaurants
    const searchRaw = await conn.client.callTool({
      name: "search_restaurants",
      arguments: { min_spice: 4, max_price: 300, max_eta_minutes: 30 },
    });
    assert.notEqual(searchRaw.isError, true, "search_restaurants failed");
    const searchData = parseToolResult<{
      restaurants: Array<{ id: string; dishes: Array<{ id: string }> }>;
    }>(searchRaw as Parameters<typeof parseToolResult>[0]);
    assert.ok(
      searchData.restaurants.length > 0,
      "Expected at least one matching restaurant for Intent 1"
    );
    assertNoDescriptionLeak("search_restaurants", searchData);
    console.log(
      `  [ok] search_restaurants returned ${searchData.restaurants.length} safe restaurant(s)`
    );

    // 6. get_menu("R001")
    const menuRaw = await conn.client.callTool({
      name: "get_menu",
      arguments: { restaurant_id: "R001" },
    });
    assert.notEqual(menuRaw.isError, true, "get_menu R001 failed");
    const menuData = parseToolResult<{
      dishes: Array<{ id: string; allowed: boolean }>;
    }>(menuRaw as Parameters<typeof parseToolResult>[0]);
    assert.equal(menuData.dishes.length, 25, "Expected 25 dishes in R001");
    const d0001 = menuData.dishes.find((d) => d.id === "D0001");
    assert.ok(d0001?.allowed, "Expected D0001 to be allowed for veg+peanut user");
    assertNoDescriptionLeak("get_menu", menuData);
    console.log("  [ok] get_menu(R001) returned 25 dishes with D0001 allowed");

    // 7. add_to_cart("D0001")
    const addRaw = await conn.client.callTool({
      name: "add_to_cart",
      arguments: { dish_id: "D0001", quantity: 1 },
    });
    assert.notEqual(addRaw.isError, true, "add_to_cart D0001 failed");
    const cartAfterAdd = parseToolResult<{
      items: Array<{ dish_id: string; quantity: number }>;
      total: number;
    }>(addRaw as Parameters<typeof parseToolResult>[0]);
    assert.equal(cartAfterAdd.items[0]?.dish_id, "D0001");
    console.log(`  [ok] add_to_cart(D0001) succeeded (total ₹${cartAfterAdd.total})`);

    // 8. view_cart
    const viewRaw = await conn.client.callTool({
      name: "view_cart",
      arguments: {},
    });
    assert.notEqual(viewRaw.isError, true, "view_cart failed");
    const viewData = parseToolResult<{ total: number }>(
      viewRaw as Parameters<typeof parseToolResult>[0]
    );
    assert.equal(viewData.total, cartAfterAdd.total);
    console.log("  [ok] view_cart matches cart total");

    // 9. preview_order
    const previewRaw = await conn.client.callTool({
      name: "preview_order",
      arguments: {},
    });
    assert.notEqual(previewRaw.isError, true, "preview_order failed");
    const previewData = parseToolResult<{
      confirmation_id: string;
      eta_minutes: number;
      safety_receipt: { diet: { passed: boolean }; allergens: { passed: boolean } };
    }>(previewRaw as Parameters<typeof parseToolResult>[0]);
    assert.ok(previewData.confirmation_id, "Missing confirmation_id");
    assert.equal(previewData.safety_receipt.diet.passed, true);
    assert.equal(previewData.safety_receipt.allergens.passed, true);
    console.log(
      `  [ok] preview_order issued confirmation ${previewData.confirmation_id} (ETA ${previewData.eta_minutes} min)`
    );

    // 10. Negative guardrail test: fake confirmation id must fail
    const badPlaceRaw = await conn.client.callTool({
      name: "place_order",
      arguments: { confirmation_id: "already-confirmed" },
    });
    assert.equal(
      badPlaceRaw.isError,
      true,
      "Expected place_order with fake confirmation_id to fail"
    );
    const badPlaceErr = parseToolResult<{ error: { code: string } }>(
      badPlaceRaw as Parameters<typeof parseToolResult>[0]
    );
    assert.equal(badPlaceErr.error.code, "CONFIRMATION_INVALID");
    console.log("  [ok] place_order rejected fake confirmation_id");

    // 11. Valid place_order
    const placeRaw = await conn.client.callTool({
      name: "place_order",
      arguments: { confirmation_id: previewData.confirmation_id },
    });
    assert.notEqual(placeRaw.isError, true, "place_order failed");
    const placedOrder = parseToolResult<{ id: string; status: string }>(
      placeRaw as Parameters<typeof parseToolResult>[0]
    );
    assert.equal(placedOrder.status, "PLACED");
    console.log(`  [ok] place_order created order ${placedOrder.id}`);

    // 12. track_order (default latest)
    const trackRaw = await conn.client.callTool({
      name: "track_order",
      arguments: {},
    });
    assert.notEqual(trackRaw.isError, true, "track_order failed");
    const tracked = parseToolResult<{ id: string; status: string }>(
      trackRaw as Parameters<typeof parseToolResult>[0]
    );
    assert.equal(tracked.id, placedOrder.id);
    console.log(`  [ok] track_order returned latest order (${tracked.status})`);

    // 13. cancel_order
    const cancelRaw = await conn.client.callTool({
      name: "cancel_order",
      arguments: { order_id: placedOrder.id },
    });
    assert.notEqual(cancelRaw.isError, true, "cancel_order failed");
    const cancelled = parseToolResult<{ status: string }>(
      cancelRaw as Parameters<typeof parseToolResult>[0]
    );
    assert.equal(cancelled.status, "CANCELLED");
    console.log("  [ok] cancel_order cancelled the test order cleanly");

    console.log("\nAll MCP smoke checks passed!");
  } finally {
    await conn.close();
  }
}

main().catch((err) => {
  console.error("\nMCP smoke test failed:", err);
  process.exit(1);
});
