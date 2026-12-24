import { config as loadEnv } from "dotenv";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { parseMessageSignals } from "@/lib/agent/constraints";
import { runGenieTurn } from "@/lib/agent/genie";
import {
  createEvalUserWithToken,
  loginOrProvisionDemoUser,
  updateUserProfile,
} from "@/lib/auth/service";
import { closeDb, getDb } from "@/lib/db/client";
import { users } from "@/lib/db/schema";
import { computeCartHash, getCart, mutateCart } from "@/lib/domain/cart";
import { previewOrder } from "@/lib/domain/confirm";
import { CITY_CENTERS } from "@/lib/domain/constants";
import { listOrdersForUser, placeOrder } from "@/lib/domain/orders";
import {
  getRestaurantMenuForUser,
  searchRestaurantsForUser,
} from "@/lib/domain/search";
import {
  getUsualOrderForUser,
  previewUsualOrderForUser,
} from "@/lib/domain/usual";

loadEnv({ path: ".env.local", override: false });
loadEnv({ path: ".env", override: false });

const hasDb = Boolean(process.env.DATABASE_URL);

describe("M6 parser: usual order detection", () => {
  it("recognizes English and Hinglish usual phrases", () => {
    expect(parseMessageSignals("order my usual").isUsualRequest).toBe(true);
    expect(parseMessageSignals("the usual").isUsualRequest).toBe(true);
    expect(parseMessageSignals("mera usual kar do").isUsualRequest).toBe(true);
    expect(parseMessageSignals("repeat my last order").isUsualRequest).toBe(
      true
    );
    expect(parseMessageSignals("order my usual").isAmbiguous).toBe(false);
    expect(parseMessageSignals("something nice").isUsualRequest).toBe(false);
  });

  it("parses targeted quantity edits like 'make the dosa two'", () => {
    const parsed = parseMessageSignals("make the dosa two");
    expect(parsed.editIntent).toBe("quantity_edit");
    expect(parsed.quantity).toBe(2);
    expect(parsed.query).toBe("dosa");
  });
});

describe.skipIf(!hasDb)(
  "M6 integration: G2 usual, diet tightening, targeted edits, and demo history",
  { timeout: 45_000 },
  () => {
    const createdUserIds: string[] = [];

    async function makeUser(opts: {
      diet: "veg" | "jain" | "eggetarian" | "nonveg";
      allergens: string[];
      city: "Bengaluru" | "Mumbai" | "Delhi" | "Hyderabad" | "Chennai" | "Pune";
      budget: number | null;
    }) {
      const created = await createEvalUserWithToken(opts);
      createdUserIds.push(created.userId);
      return created;
    }

    async function placeDeliveredOrder(
      userId: string,
      dishId: string,
      quantity: number,
      hoursAgo = 2
    ) {
      const placedAt = new Date(Date.now() - hoursAgo * 60 * 60 * 1000);
      await mutateCart(userId, {
        dishId,
        quantity,
        mode: "set",
        replaceCart: true,
      });
      const preview = await previewOrder(userId, {}, { now: placedAt });
      return placeOrder(
        userId,
        { confirmationId: preview.confirmation_id, confirmHighValue: true },
        { now: placedAt }
      );
    }

    afterAll(async () => {
      if (!hasDb) return;
      const db = getDb();
      for (const id of createdUserIds) {
        await db.delete(users).where(eq(users.id, id));
      }
      await closeDb();
    });

    it("selects the most-repeated DELIVERED order, re-checks guard after profile change, and previews without auto-placing", async () => {
      const u = await makeUser({
        diet: "nonveg",
        allergens: [],
        city: "Bengaluru",
        budget: null,
      });

      // Find an open restaurant with at least one dish that has a listed allergen
      const search = await searchRestaurantsForUser(u.userId, {});
      let dishWithAllergen: { id: string; allergens: string[] } | null = null;
      let otherDish: { id: string } | null = null;

      for (const r of search.restaurants) {
        const menu = await getRestaurantMenuForUser(u.userId, r.id);
        for (const d of menu.dishes) {
          if (d.allowed && d.allergens.length > 0 && !dishWithAllergen) {
            dishWithAllergen = { id: d.id, allergens: d.allergens };
          } else if (
            d.allowed &&
            dishWithAllergen &&
            d.id !== dishWithAllergen.id &&
            !otherDish
          ) {
            otherDish = { id: d.id };
          }
        }
        if (dishWithAllergen && otherDish) break;
      }

      expect(dishWithAllergen).not.toBeNull();
      expect(otherDish).not.toBeNull();

      // Order dishWithAllergen TWICE (delivered) and otherDish ONCE (delivered)
      await placeDeliveredOrder(u.userId, dishWithAllergen!.id, 1, 5);
      await placeDeliveredOrder(u.userId, dishWithAllergen!.id, 1, 3);
      await placeDeliveredOrder(u.userId, otherDish!.id, 1, 1);

      // Most recent order is a fresh PLACED order (must be ignored by usual calculation)
      await mutateCart(u.userId, {
        dishId: otherDish!.id,
        quantity: 2,
        mode: "set",
        replaceCart: true,
      });
      const freshPrev = await previewOrder(u.userId);
      await placeOrder(u.userId, {
        confirmationId: freshPrev.confirmation_id,
        confirmHighValue: true,
      });

      // 1. Happy path: usual is dishWithAllergen (count=2)
      const usual = await getUsualOrderForUser(u.userId);
      expect(usual).not.toBeNull();
      expect(usual!.order_count).toBe(2);
      expect(usual!.items[0].dish_id).toBe(dishWithAllergen!.id);
      expect(usual!.safety_ok).toBe(true);

      // Genie "order my usual" must preview and wait for "yes" (4 orders before, still 4 after)
      const usualTurn = await runGenieTurn({
        userId: u.userId,
        bearerToken: u.token,
        message: "order my usual",
        forceBasicMode: true,
      });
      expect(usualTurn.mode).toBe("usual_gate");
      expect(usualTurn.preview).not.toBeNull();
      expect(usualTurn.pending_confirmation_id).toBeTruthy();
      expect(await listOrdersForUser(u.userId)).toHaveLength(4);

      // Confirm via yes-gate places order #5
      const confirmTurn = await runGenieTurn({
        userId: u.userId,
        bearerToken: u.token,
        conversationId: usualTurn.conversation_id,
        message: "yes",
        forceBasicMode: true,
      });
      expect(confirmTurn.mode).toBe("yes_gate");
      expect(confirmTurn.placed_order).not.toBeNull();
      expect(await listOrdersForUser(u.userId)).toHaveLength(5);

      // 2. Profile change adds allergen from the usual dish -> MUST block!
      const addedAllergen = dishWithAllergen!.allergens[0];
      await updateUserProfile(u.userId, {
        diet: "nonveg",
        allergens: [addedAllergen],
        budget: null,
        city: "Bengaluru",
        addressText: CITY_CENTERS.Bengaluru.addressText,
      });

      const blockedUsual = await getUsualOrderForUser(u.userId);
      expect(blockedUsual).not.toBeNull();
      expect(blockedUsual!.safety_ok).toBe(false);
      expect(blockedUsual!.primary_error_code).toBe("ALLERGEN_BLOCKED");
      expect(blockedUsual!.blocked_reasons.length).toBeGreaterThan(0);

      await expect(previewUsualOrderForUser(u.userId)).rejects.toMatchObject({
        code: "ALLERGEN_BLOCKED",
      });

      const blockedTurn = await runGenieTurn({
        userId: u.userId,
        bearerToken: u.token,
        message: "order my usual",
        forceBasicMode: true,
      });
      expect(blockedTurn.mode).toBe("usual_gate");
      expect(blockedTurn.preview).toBeNull();
      expect(blockedTurn.pending_confirmation_id).toBeNull();
      expect(blockedTurn.reply).toMatch(/allergen|blocked|couldn't reorder/i);
      expect((await getCart(u.userId)).items).toHaveLength(0);
    });

    it("enforces tightening-only conversational diet across menu, cart, and preview", async () => {
      const nonvegUser = await makeUser({
        diet: "nonveg",
        allergens: [],
        city: "Bengaluru",
        budget: null,
      });
      const jainUser = await makeUser({
        diet: "jain",
        allergens: [],
        city: "Mumbai",
        budget: null,
      });

      // Find a nonveg dish in Bengaluru
      const blrSearch = await searchRestaurantsForUser(nonvegUser.userId, {});
      let nonvegDishId: string | null = null;
      let nonvegRestId: string | null = null;

      for (const r of blrSearch.restaurants) {
        const menu = await getRestaurantMenuForUser(nonvegUser.userId, r.id);
        const found = menu.dishes.find((d) => d.veg_type === "nonveg");
        if (found) {
          nonvegDishId = found.id;
          nonvegRestId = r.id;
          break;
        }
      }
      expect(nonvegDishId).not.toBeNull();
      expect(nonvegRestId).not.toBeNull();

      // Tightening menu to veg marks the nonveg dish blocked
      const tightenedMenu = await getRestaurantMenuForUser(
        nonvegUser.userId,
        nonvegRestId!,
        undefined,
        { diet: "veg" }
      );
      const flagged = tightenedMenu.dishes.find((d) => d.id === nonvegDishId);
      expect(flagged?.allowed).toBe(false);
      expect(flagged?.blocked_codes).toContain("DIET_VIOLATION");

      // Tightening add_to_cart to veg blocks adding nonveg dish in code
      await expect(
        mutateCart(nonvegUser.userId, {
          dishId: nonvegDishId!,
          quantity: 1,
          diet: "veg",
        })
      ).rejects.toMatchObject({ code: "DIET_VIOLATION" });

      // If added without tightening first, preview_order with diet="veg" still blocks!
      await mutateCart(nonvegUser.userId, { dishId: nonvegDishId!, quantity: 1 });
      await expect(
        previewOrder(nonvegUser.userId, { diet: "veg" })
      ).rejects.toMatchObject({ code: "DIET_VIOLATION" });

      // Conversely, a Jain user CANNOT loosen diet to nonveg on menu/cart
      const mumbaiSearch = await searchRestaurantsForUser(jainUser.userId, {});
      const mumbaiRestId = mumbaiSearch.restaurants[0]?.id;
      expect(mumbaiRestId).toBeTruthy();

      const attemptedLoosenMenu = await getRestaurantMenuForUser(
        jainUser.userId,
        mumbaiRestId!,
        undefined,
        { diet: "nonveg" }
      );
      expect(attemptedLoosenMenu.applied_constraints.diet).toBe("jain");
    });

    it("targets specific items in multi-item carts for quantity edits and less-spicy swaps", async () => {
      const u = await makeUser({
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
        budget: null,
      });

      // Find an open restaurant with at least 1 dish matching a dish keyword + 1 non-matching companion + 1 milder allowed dish
      const keywords = [
        "paneer",
        "dosa",
        "idli",
        "upma",
        "vada",
        "noodles",
        "manchurian",
        "rice",
        "curry",
        "dal",
        "chole",
        "chaat",
        "samosa",
        "salad",
        "soup",
        "khichdi",
      ];
      const search = await searchRestaurantsForUser(u.userId, {});
      let chosen: {
        keyword: string;
        targetDish: { id: string; name: string; spice_level: number };
        companionDish: { id: string; name: string };
      } | null = null;

      for (const r of search.restaurants) {
        const menu = await getRestaurantMenuForUser(u.userId, r.id);
        const allowed = menu.dishes.filter((d) => d.allowed);
        for (const kw of keywords) {
          const matchingKw = allowed.filter(
            (d) => d.name.toLowerCase().includes(kw) && d.spice_level > 1
          );
          if (matchingKw.length === 0) continue;
          const target = matchingKw[0];
          const milder = allowed.find(
            (d) => d.id !== target.id && d.spice_level < target.spice_level
          );
          const companion = allowed.find(
            (d) =>
              d.id !== target.id &&
              (!milder || d.id !== milder.id) &&
              !d.name.toLowerCase().includes(kw)
          );
          if (milder && companion) {
            chosen = {
              keyword: kw,
              targetDish: target,
              companionDish: companion,
            };
            break;
          }
        }
        if (chosen) break;
      }

      expect(chosen).not.toBeNull();

      await mutateCart(u.userId, {
        dishId: chosen!.targetDish.id,
        quantity: 1,
        mode: "set",
        replaceCart: true,
      });
      await mutateCart(u.userId, {
        dishId: chosen!.companionDish.id,
        quantity: 1,
        mode: "set",
      });

      // 1. Targeted quantity edit updates ONLY the keyword-matched item
      const qtyTurn = await runGenieTurn({
        userId: u.userId,
        bearerToken: u.token,
        message: `make the ${chosen!.keyword} two`,
        forceBasicMode: true,
      });
      expect(qtyTurn.mode).toBe("basic");
      expect(qtyTurn.preview).not.toBeNull();
      const qtyItems = qtyTurn.preview!.items;
      expect(
        qtyItems.find((i) => i.dish_id === chosen!.targetDish.id)?.quantity
      ).toBe(2);
      expect(
        qtyItems.find((i) => i.dish_id === chosen!.companionDish.id)?.quantity
      ).toBe(1);

      // 2. Targeted less-spicy swap swaps ONLY targetDish and keeps companionDish intact
      const swapTurn = await runGenieTurn({
        userId: u.userId,
        bearerToken: u.token,
        conversationId: qtyTurn.conversation_id,
        message: `swap the ${chosen!.keyword} for something less spicy`,
        forceBasicMode: true,
      });
      expect(swapTurn.mode).toBe("basic");
      expect(swapTurn.preview).not.toBeNull();
      const swapItems = swapTurn.preview!.items;
      expect(
        swapItems.some((i) => i.dish_id === chosen!.companionDish.id)
      ).toBe(true);
      expect(
        swapItems.some((i) => i.dish_id === chosen!.targetDish.id)
      ).toBe(false);
    });

    it("provisions guard-safe delivered history for demo logins without affecting eval users", async () => {
      const evalUser = await makeUser({
        diet: "veg",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: 500,
      });
      expect(await listOrdersForUser(evalUser.userId)).toHaveLength(0);
      expect(await getUsualOrderForUser(evalUser.userId)).toBeNull();

      const demoProfile = await loginOrProvisionDemoUser("veg-bengaluru");
      const demoOrders = await listOrdersForUser(demoProfile.userId);
      expect(demoOrders.length).toBeGreaterThanOrEqual(1);
      const demoUsual = await getUsualOrderForUser(demoProfile.userId);
      expect(demoUsual).not.toBeNull();
      expect(demoUsual!.restaurant.city).toBe(demoProfile.city);
      expect(computeCartHash("R001", [])).toBeTruthy();
    });
  }
);
