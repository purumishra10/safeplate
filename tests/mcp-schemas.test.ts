import { describe, expect, it } from "vitest";
import { OPTIONS as mcpOptions, POST as mcpPost } from "@/app/mcp/route";
import { DomainError } from "@/lib/domain/errors";
import {
  MCP_TOOL_NAMES,
  addToCartInputSchema,
  searchRestaurantsInputSchema,
  trackOrderInputSchema,
} from "@/lib/mcp/schemas";
import { formatMcpError } from "@/lib/mcp/server";

describe("MCP tool contract, schemas, CORS, and auth gates", () => {
  it("exposes the exact 8 fixed-contract tool names", () => {
    expect(MCP_TOOL_NAMES).toEqual([
      "search_restaurants",
      "get_menu",
      "add_to_cart",
      "view_cart",
      "preview_order",
      "place_order",
      "track_order",
      "cancel_order",
    ]);
  });

  it("applies defaults and bounds on Zod input schemas", () => {
    expect(addToCartInputSchema.parse({ dish_id: "D0001" })).toEqual({
      dish_id: "D0001",
      quantity: 1,
      mode: "add",
    });

    // set 0 removes an item
    expect(
      addToCartInputSchema.parse({ dish_id: "D0001", quantity: 0, mode: "set" })
    ).toEqual({
      dish_id: "D0001",
      quantity: 0,
      mode: "set",
    });

    expect(() =>
      addToCartInputSchema.parse({ dish_id: "D0001", quantity: 21 })
    ).toThrow();

    expect(searchRestaurantsInputSchema.parse({})).toEqual({});
    expect(trackOrderInputSchema.parse({})).toEqual({});
  });

  it("formats DomainError into isError: true JSON without structuredContent", () => {
    const err = new DomainError(
      "ALLERGEN_BLOCKED",
      "Contains blocked allergen: peanut",
      400,
      { allergen: "peanut" }
    );
    const res = formatMcpError(err);
    expect(res.isError).toBe(true);
    expect("structuredContent" in res).toBe(false);
    expect(res.content).toHaveLength(1);
    expect(JSON.parse(res.content[0].text)).toEqual({
      error: {
        code: "ALLERGEN_BLOCKED",
        message: "Contains blocked allergen: peanut",
        details: { allergen: "peanut" },
      },
    });
  });

  it("responds to OPTIONS with CORS headers and rejects unauthenticated POST with 401", async () => {
    const optRes = await mcpOptions();
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(optRes.headers.get("Access-Control-Expose-Headers")).toContain(
      "mcp-protocol-version"
    );

    const req = new Request("http://localhost/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    const postRes = await mcpPost(req);
    expect(postRes.status).toBe(401);
    expect(postRes.headers.get("WWW-Authenticate")).toContain("Bearer");
    expect(postRes.headers.get("Access-Control-Allow-Origin")).toBe("*");

    const body = await postRes.json();
    expect(body).toMatchObject({ error: { code: "UNAUTHORIZED" } });
  });
});
