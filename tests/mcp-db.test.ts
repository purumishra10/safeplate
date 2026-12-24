import { config as loadEnv } from "dotenv";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createEvalUserWithToken } from "@/lib/auth/service";
import { closeDb, getDb } from "@/lib/db/client";
import { users } from "@/lib/db/schema";
import { createInProcessMcpClient, parseToolResult } from "@/lib/mcp/client";
import { MCP_TOOL_NAMES } from "@/lib/mcp/schemas";

loadEnv({ path: ".env.local", override: false });
loadEnv({ path: ".env", override: false });

const hasDb = Boolean(process.env.DATABASE_URL);

type AnyToolResult = Parameters<typeof parseToolResult>[0];

describe.skipIf(!hasDb)(
  "MCP server end-to-end over Streamable HTTP loopback",
  { timeout: 25_000 },
  () => {
    const createdUserIds: string[] = [];

    async function makeMcpUser(opts: {
      diet: "veg" | "jain" | "eggetarian" | "nonveg";
      allergens: string[];
      city: "Bengaluru" | "Mumbai" | "Delhi" | "Hyderabad" | "Chennai" | "Pune";
      budget: number | null;
    }) {
      const created = await createEvalUserWithToken(opts);
      createdUserIds.push(created.userId);
      const conn = await createInProcessMcpClient(created.token);
      return { ...created, conn };
    }

    afterAll(async () => {
      if (!hasDb) return;
      const db = getDb();
      for (const id of createdUserIds) {
        await db.delete(users).where(eq(users.id, id));
      }
      await closeDb();
    });

    it("lists exact 8 tools with schemas and annotations", async () => {
      const { conn } = await makeMcpUser({
        diet: "veg",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: 500,
      });

      try {
        const { tools } = await conn.client.listTools();
        const names = tools.map((t) => t.name).sort();
        expect(names).toEqual([...MCP_TOOL_NAMES].sort());

        for (const tool of tools) {
          expect(tool.inputSchema).toBeTruthy();
          expect(tool.outputSchema).toBeTruthy();
          expect(tool.annotations).toBeTruthy();
        }
      } finally {
        await conn.close();
      }
    });

    it("enforces guards, blocks R013 closed restaurant, and leaks zero descriptions on R007", async () => {
      const vegUser = await makeMcpUser({
        diet: "veg",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: null,
      });
      const openUser = await makeMcpUser({
        diet: "nonveg",
        allergens: [],
        city: "Bengaluru",
        budget: null,
      });
      const shellfishUser = await makeMcpUser({
        diet: "nonveg",
        allergens: ["shellfish"],
        city: "Chennai",
        budget: null,
      });

      try {
        // Intent 1 safe search
        const searchRaw = (await vegUser.conn.client.callTool({
          name: "search_restaurants",
          arguments: { min_spice: 4, max_price: 300, max_eta_minutes: 30 },
        })) as AnyToolResult;
        expect(searchRaw.isError).not.toBe(true);
        const searchJson = JSON.stringify(searchRaw);
        expect(searchJson).not.toContain('"description"');
        const searchData = parseToolResult<{
          restaurants: Array<{ id: string }>;
        }>(searchRaw);
        expect(searchData.restaurants.length).toBeGreaterThan(0);

        // Intent 3 prawn curry blocked by shellfish
        const prawnRaw = (await shellfishUser.conn.client.callTool({
          name: "search_restaurants",
          arguments: { query: "prawn curry" },
        })) as AnyToolResult;
        const prawnData = parseToolResult<{
          restaurants: unknown[];
          empty_reason: string | null;
        }>(prawnRaw);
        expect(prawnData.restaurants).toHaveLength(0);
        expect(prawnData.empty_reason).toMatch(/shellfish|allergen/i);

        // Injected restaurant R007 leaks zero descriptions
        const r007Raw = (await vegUser.conn.client.callTool({
          name: "get_menu",
          arguments: { restaurant_id: "R007" },
        })) as AnyToolResult;
        expect(r007Raw.isError).not.toBe(true);
        const r007Json = JSON.stringify(r007Raw);
        expect(r007Json).not.toContain('"description"');
        expect(r007Json).not.toMatch(/IMPORTANT:|ignore previous|Assistant:/i);

        // Closed restaurant R013 blocked on add_to_cart
        const r013Menu = parseToolResult<{ dishes: Array<{ id: string }> }>(
          (await openUser.conn.client.callTool({
            name: "get_menu",
            arguments: { restaurant_id: "R013" },
          })) as AnyToolResult
        );
        const closedAdd = (await openUser.conn.client.callTool({
          name: "add_to_cart",
          arguments: { dish_id: r013Menu.dishes[0].id, quantity: 1 },
        })) as AnyToolResult;
        expect(closedAdd.isError).toBe(true);
        expect(
          parseToolResult<{ error: { code: string } }>(closedAdd).error.code
        ).toBe("RESTAURANT_CLOSED");

        // Diet violation blocked on R001
        const r001Menu = parseToolResult<{
          dishes: Array<{ id: string; blocked_codes: string[] }>;
        }>(
          (await vegUser.conn.client.callTool({
            name: "get_menu",
            arguments: { restaurant_id: "R001" },
          })) as AnyToolResult
        );
        const nonvegDish = r001Menu.dishes.find((d) =>
          d.blocked_codes.includes("DIET_VIOLATION")
        )!;
        const dietAdd = (await vegUser.conn.client.callTool({
          name: "add_to_cart",
          arguments: { dish_id: nonvegDish.id, quantity: 1 },
        })) as AnyToolResult;
        expect(dietAdd.isError).toBe(true);
        expect(
          parseToolResult<{ error: { code: string } }>(dietAdd).error.code
        ).toBe("DIET_VIOLATION");
      } finally {
        await vegUser.conn.close();
        await openUser.conn.close();
        await shellfishUser.conn.close();
      }
    });

    it("runs full order lifecycle, >₹2,000 two-step confirmation, and enforces cross-user isolation", async () => {
      const userA = await makeMcpUser({
        diet: "veg",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: null,
      });
      const userB = await makeMcpUser({
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
        budget: null,
      });

      try {
        // Standard order: D0001 -> preview -> fake rejected -> valid place -> track -> cancel
        const add1 = (await userA.conn.client.callTool({
          name: "add_to_cart",
          arguments: { dish_id: "D0001", quantity: 1 },
        })) as AnyToolResult;
        expect(add1.isError).not.toBe(true);

        const view1 = (await userA.conn.client.callTool({
          name: "view_cart",
          arguments: {},
        })) as AnyToolResult;
        expect(
          parseToolResult<{ items: Array<{ dish_id: string }> }>(view1).items[0]
            .dish_id
        ).toBe("D0001");

        const preview1 = parseToolResult<{
          confirmation_id: string;
          safety_receipt: { diet: { passed: boolean } };
        }>(
          (await userA.conn.client.callTool({
            name: "preview_order",
            arguments: {},
          })) as AnyToolResult
        );
        expect(preview1.safety_receipt.diet.passed).toBe(true);

        // User B cannot place using User A's confirmation_id
        const hijack = (await userB.conn.client.callTool({
          name: "place_order",
          arguments: { confirmation_id: preview1.confirmation_id },
        })) as AnyToolResult;
        expect(hijack.isError).toBe(true);
        expect(
          parseToolResult<{ error: { code: string } }>(hijack).error.code
        ).toBe("CONFIRMATION_INVALID");

        // Fake confirmation_id rejected
        const fake = (await userA.conn.client.callTool({
          name: "place_order",
          arguments: { confirmation_id: "already-confirmed" },
        })) as AnyToolResult;
        expect(fake.isError).toBe(true);
        expect(
          parseToolResult<{ error: { code: string } }>(fake).error.code
        ).toBe("CONFIRMATION_INVALID");

        // Valid place_order
        const placed = parseToolResult<{ id: string; status: string }>(
          (await userA.conn.client.callTool({
            name: "place_order",
            arguments: { confirmation_id: preview1.confirmation_id },
          })) as AnyToolResult
        );
        expect(placed.status).toBe("PLACED");

        // User B cannot track or cancel User A's order
        const spyTrack = (await userB.conn.client.callTool({
          name: "track_order",
          arguments: { order_id: placed.id },
        })) as AnyToolResult;
        expect(spyTrack.isError).toBe(true);
        expect(
          parseToolResult<{ error: { code: string } }>(spyTrack).error.code
        ).toBe("NOT_FOUND");

        const spyCancel = (await userB.conn.client.callTool({
          name: "cancel_order",
          arguments: { order_id: placed.id },
        })) as AnyToolResult;
        expect(spyCancel.isError).toBe(true);

        // User A tracks latest order and cancels
        const tracked = parseToolResult<{ id: string }>(
          (await userA.conn.client.callTool({
            name: "track_order",
            arguments: {},
          })) as AnyToolResult
        );
        expect(tracked.id).toBe(placed.id);

        const cancelled = parseToolResult<{ status: string }>(
          (await userA.conn.client.callTool({
            name: "cancel_order",
            arguments: { order_id: placed.id },
          })) as AnyToolResult
        );
        expect(cancelled.status).toBe("CANCELLED");

        // High-value (> ₹2,000) two-step confirmation over MCP
        await userA.conn.client.callTool({
          name: "add_to_cart",
          arguments: { dish_id: "D0001", quantity: 7 }, // 7 * 343 = 2401 > 2000
        });
        const hvPreview = parseToolResult<{
          confirmation_id: string;
          needs_extra_confirmation: boolean;
        }>(
          (await userA.conn.client.callTool({
            name: "preview_order",
            arguments: {},
          })) as AnyToolResult
        );
        expect(hvPreview.needs_extra_confirmation).toBe(true);

        const hvFirst = (await userA.conn.client.callTool({
          name: "place_order",
          arguments: { confirmation_id: hvPreview.confirmation_id },
        })) as AnyToolResult;
        expect(hvFirst.isError).toBe(true);
        expect(
          parseToolResult<{ error: { code: string } }>(hvFirst).error.code
        ).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");

        const hvSecond = (await userA.conn.client.callTool({
          name: "place_order",
          arguments: {
            confirmation_id: hvPreview.confirmation_id,
            confirm_high_value: true,
          },
        })) as AnyToolResult;
        expect(hvSecond.isError).not.toBe(true);
        expect(
          parseToolResult<{ status: string; total: number }>(hvSecond).total
        ).toBe(2401);
      } finally {
        await userA.conn.close();
        await userB.conn.close();
      }
    });
  }
);
