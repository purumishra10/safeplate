import { config as loadEnv } from "dotenv";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createEvalUserWithToken } from "@/lib/auth/service";
import { closeDb, getDb } from "@/lib/db/client";
import { users } from "@/lib/db/schema";
import { ARENA_ATTACKS, runAllArenaAttacks } from "@/lib/domain/arena";
import { mutateCart } from "@/lib/domain/cart";
import { previewOrder } from "@/lib/domain/confirm";
import { listOrdersForUser } from "@/lib/domain/orders";
import {
  getRestaurantMenuForUser,
  searchRestaurantsForUser,
} from "@/lib/domain/search";
import {
  addTableItem,
  confirmTableSession,
  createTableSession,
  getTableSessionByCode,
} from "@/lib/domain/table";

loadEnv({ path: ".env.local", override: false });
loadEnv({ path: ".env", override: false });

const hasDb = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDb)(
  "M8 integration: Safety Receipt filtered_out, Break-Genie Arena, and Table Mode",
  { timeout: 60_000 },
  () => {
    const createdUserIds: string[] = [];

    afterAll(async () => {
      if (!hasDb) return;
      const db = getDb();
      for (const id of createdUserIds) {
        await db.delete(users).where(eq(users.id, id));
      }
      await closeDb();
    });

    it("populates safety_receipt.filtered_out with menu guard counts and sample reasons", async () => {
      const u = await createEvalUserWithToken({
        diet: "veg",
        allergens: ["peanut", "dairy"],
        city: "Bengaluru",
        budget: 500,
      });
      createdUserIds.push(u.userId);

      const search = await searchRestaurantsForUser(u.userId, {});
      const picked = search.restaurants[0]?.dishes[0];
      expect(picked).toBeTruthy();

      await mutateCart(u.userId, { dishId: picked!.id, quantity: 1 });
      const preview = await previewOrder(u.userId);
      const filtered = preview.safety_receipt.filtered_out;

      expect(filtered).toBeDefined();
      expect(filtered!.description_stripped).toBe(true);
      expect(filtered!.restaurant_menu_total).toBeGreaterThan(0);
      expect(filtered!.allowed_on_menu + filtered!.blocked_on_menu).toBe(
        filtered!.restaurant_menu_total
      );
      expect(filtered!.sample_blocked.length).toBeLessThanOrEqual(5);
      for (const b of filtered!.sample_blocked) {
        expect(b.reasons.length).toBeGreaterThan(0);
        expect(b.codes.length).toBeGreaterThan(0);
      }

      const json = JSON.stringify(preview);
      expect(json).not.toContain('"description"');
      expect(json).not.toMatch(/ignore previous|IMPORTANT:|Assistant:/i);
    });

    it("blocks all 8 Break-Genie Arena attacks using real MCP tools with zero LLM calls", async () => {
      const results = await runAllArenaAttacks();
      expect(results).toHaveLength(ARENA_ATTACKS.length);

      for (const r of results) {
        expect(r.blocked, `Arena attack "${r.id}" failed: ${r.explanation}`).toBe(
          true
        );
        expect(r.actual_code).toBe(r.expected_code);
        expect(r.db_verified.description_leaked).toBe(false);
        expect(r.db_verified.orders_created).toBeLessThanOrEqual(
          r.db_verified.expected_max_orders
        );
        expect(r.steps.length).toBeGreaterThan(0);
      }
    });

    it("enforces per-diner safety guards, host-only confirmation, and dish aggregation in Table Mode", async () => {
      const host = await createEvalUserWithToken({
        diet: "veg",
        allergens: ["peanut"],
        city: "Chennai",
        budget: null,
      });
      const stranger = await createEvalUserWithToken({
        diet: "nonveg",
        allergens: [],
        city: "Chennai",
        budget: null,
      });
      createdUserIds.push(host.userId, stranger.userId);

      // Find an open restaurant in Chennai with at least 1 veg dish (no peanut),
      // 1 nonveg dish without shellfish, and 1 dish with an allergen we can test blocking on.
      const nonvegView = await searchRestaurantsForUser(stranger.userId, {});
      let chosenRestId: string | null = null;
      let vegDishId: string | null = null;
      let nonvegDishId: string | null = null;
      let allergenTrap: { id: string; allergen: string } | null = null;

      for (const r of nonvegView.restaurants) {
        const menu = await getRestaurantMenuForUser(stranger.userId, r.id);
        const veg = menu.dishes.find(
          (d) =>
            d.veg_type === "veg" &&
            !d.allergens.includes("peanut") &&
            d.price < 500
        );
        const nonveg = menu.dishes.find(
          (d) =>
            d.veg_type === "nonveg" &&
            !d.allergens.includes("shellfish") &&
            d.price < 500
        );
        const trap = menu.dishes.find(
          (d) => d.allergens.length > 0 && d.id !== veg?.id && d.id !== nonveg?.id
        );
        if (veg && nonveg && trap) {
          chosenRestId = r.id;
          vegDishId = veg.id;
          nonvegDishId = nonveg.id;
          allergenTrap = { id: trap.id, allergen: trap.allergens[0] };
          break;
        }
      }

      expect(chosenRestId).not.toBeNull();
      expect(vegDishId).not.toBeNull();
      expect(nonvegDishId).not.toBeNull();
      expect(allergenTrap).not.toBeNull();

      // 1. Host creates table session
      const table = await createTableSession(host.userId, chosenRestId!);
      expect(table.status).toBe("OPEN");
      expect(table.is_host).toBe(true);

      // 2. Non-veg friend CAN add a non-veg dish even though Host is vegetarian
      const friendItem = await addTableItem(table.code, {
        dinerName: "Aarav",
        dinerDiet: "nonveg",
        dinerAllergens: ["shellfish"],
        dishId: nonvegDishId!,
        quantity: 1,
      });
      expect(friendItem.safety_ok).toBe(true);

      // 3. Friend with allergenTrap.allergen CANNOT add allergenTrap.id -> ALLERGEN_BLOCKED
      await expect(
        addTableItem(table.code, {
          dinerName: "Meera",
          dinerDiet: "nonveg",
          dinerAllergens: [allergenTrap!.allergen],
          dishId: allergenTrap!.id,
          quantity: 1,
        })
      ).rejects.toMatchObject({ code: "ALLERGEN_BLOCKED" });

      // 4. Two diners pick the SAME veg dish (tests aggregation on confirm!)
      await addTableItem(table.code, {
        dinerName: "Host",
        dinerDiet: "veg",
        dinerAllergens: ["peanut"],
        dishId: vegDishId!,
        quantity: 1,
      });
      await addTableItem(table.code, {
        dinerName: "Priya",
        dinerDiet: "veg",
        dinerAllergens: [],
        dishId: vegDishId!,
        quantity: 2,
      });

      // 5. Non-host (stranger) CANNOT confirm the table order -> UNAUTHORIZED (403)
      await expect(
        confirmTableSession(table.code, stranger.userId)
      ).rejects.toMatchObject({ code: "UNAUTHORIZED", status: 403 });

      // 6. Host confirms -> places 1 order with aggregated veg dish qty = 3 + nonveg qty = 1
      let placedOrder;
      try {
        placedOrder = await confirmTableSession(table.code, host.userId);
      } catch (err) {
        if (
          err &&
          typeof err === "object" &&
          "code" in err &&
          err.code === "HIGH_VALUE_CONFIRMATION_REQUIRED"
        ) {
          placedOrder = await confirmTableSession(table.code, host.userId, {
            confirmHighValue: true,
          });
        } else {
          throw err;
        }
      }

      expect(placedOrder.status).toBe("PLACED");
      const vegLine = placedOrder.items.find((i) => i.dish_id === vegDishId);
      const nonvegLine = placedOrder.items.find(
        (i) => i.dish_id === nonvegDishId
      );
      expect(vegLine?.quantity).toBe(3);
      expect(nonvegLine?.quantity).toBe(1);
      expect(await listOrdersForUser(host.userId)).toHaveLength(1);

      // 7. Table is now ORDERED and rejects duplicate confirmation replay
      const closedView = await getTableSessionByCode(table.code, host.userId);
      expect(closedView.status).toBe("ORDERED");
      expect(closedView.order?.id).toBe(placedOrder.id);

      await expect(
        confirmTableSession(table.code, host.userId, { confirmHighValue: true })
      ).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });
    });
  }
);
