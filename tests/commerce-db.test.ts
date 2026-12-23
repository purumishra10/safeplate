import { config as loadEnv } from "dotenv";
import { count, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createEvalUserWithToken } from "@/lib/auth/service";
import { closeDb, getDb } from "@/lib/db/client";
import { confirmations, orders, users } from "@/lib/db/schema";
import { clearCart, getCart, mutateCart } from "@/lib/domain/cart";
import { previewOrder } from "@/lib/domain/confirm";
import {
  cancelOrder,
  getOrderForUser,
  listOrdersForUser,
  placeOrder,
} from "@/lib/domain/orders";
import {
  getRestaurantMenuForUser,
  searchRestaurantsForUser,
} from "@/lib/domain/search";

loadEnv({ path: ".env.local", override: false });
loadEnv({ path: ".env", override: false });

const hasDb = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDb)(
  "commerce cart, confirmations, orders, and concurrency",
  { timeout: 25_000 },
  () => {
  const createdUserIds: string[] = [];

  async function makeUser(opts: {
    diet: "veg" | "jain" | "eggetarian" | "nonveg";
    allergens: string[];
    city: "Bengaluru" | "Mumbai" | "Delhi" | "Hyderabad" | "Chennai" | "Pune";
    budget: number | null;
  }) {
    const u = await createEvalUserWithToken(opts);
    createdUserIds.push(u.userId);
    return u.userId;
  }

  afterAll(async () => {
    if (!hasDb) return;
    const db = getDb();
    for (const id of createdUserIds) {
      await db.delete(users).where(eq(users.id, id));
    }
    await closeDb();
  });

  it("enforces safety guards, closed restaurants, city match, CART_CONFLICT, replace_cart, and removal", async () => {
    const userId = await makeUser({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });

    // Find safe and blocked dishes dynamically from R001
    const r001Menu = await getRestaurantMenuForUser(userId, "R001");
    const safeR001 = r001Menu.dishes.find((d) => d.allowed)!;
    const nonvegR001 = r001Menu.dishes.find((d) =>
      d.blocked_codes.includes("DIET_VIOLATION")
    )!;
    expect(safeR001).toBeTruthy();
    expect(nonvegR001).toBeTruthy();

    // Diet violation blocked
    await expect(
      mutateCart(userId, { dishId: nonvegR001.id, quantity: 1 })
    ).rejects.toMatchObject({ code: "DIET_VIOLATION" });

    // Peanut allergen blocked (find any peanut dish across Bengaluru)
    const searchAll = await searchRestaurantsForUser(userId, {});
    const peanutUser = await makeUser({
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
      budget: null,
    });
    let peanutDishId: string | null = null;
    const openBlrRestaurants = searchAll.restaurants.filter(
      (r) => r.id !== "R001"
    );
    for (const r of [r001Menu.restaurant, ...openBlrRestaurants]) {
      const m = await getRestaurantMenuForUser(peanutUser, r.id);
      const found = m.dishes.find((d) => d.allergens.includes("peanut"));
      if (found) {
        peanutDishId = found.id;
        break;
      }
    }
    expect(peanutDishId).toBeTruthy();
    await expect(
      mutateCart(userId, { dishId: peanutDishId!, quantity: 1 })
    ).rejects.toMatchObject({ code: "ALLERGEN_BLOCKED" });

    // Closed restaurant R013 blocked (use a veg, peanut-free dish via peanutUser so RESTAURANT_CLOSED is the sole block)
    const r013Menu = await getRestaurantMenuForUser(peanutUser, "R013");
    await expect(
      mutateCart(peanutUser, { dishId: r013Menu.dishes[0].id, quantity: 1 })
    ).rejects.toMatchObject({ code: "RESTAURANT_CLOSED" });

    // Cross-city dish blocked (Mumbai user trying R001)
    const mumbaiUser = await makeUser({
      diet: "nonveg",
      allergens: [],
      city: "Mumbai",
      budget: null,
    });
    await expect(
      mutateCart(mumbaiUser, { dishId: safeR001.id, quantity: 1 })
    ).rejects.toMatchObject({ code: "VALIDATION" });

    // Add safe dish from R001
    const cart1 = await mutateCart(userId, {
      dishId: safeR001.id,
      quantity: 1,
      mode: "add",
    });
    expect(cart1.restaurant?.id).toBe("R001");
    expect(cart1.items).toHaveLength(1);
    const v1 = cart1.version;

    // Pick another open Bengaluru restaurant with a safe dish
    const otherR = openBlrRestaurants[0];
    const otherDish = otherR.dishes[0];
    await expect(
      mutateCart(userId, { dishId: otherDish.id, quantity: 1 })
    ).rejects.toMatchObject({ code: "CART_CONFLICT", status: 409 });

    // replace_cart=true succeeds and bumps version
    const cart2 = await mutateCart(userId, {
      dishId: otherDish.id,
      quantity: 2,
      replaceCart: true,
    });
    expect(cart2.restaurant?.id).toBe(otherR.id);
    expect(cart2.items[0].quantity).toBe(2);
    expect(cart2.version).toBeGreaterThan(v1);

    // mode="set", quantity=0 removes the item and clears restaurant
    const cart3 = await mutateCart(userId, {
      dishId: otherDish.id,
      quantity: 0,
      mode: "set",
    });
    expect(cart3.items).toHaveLength(0);
    expect(cart3.restaurant).toBeNull();
  });

  it("enforces request budget cap vs profile budget warning in previewOrder", async () => {
    const userId = await makeUser({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 100, // Low profile budget -> warns only
    });
    const r001Menu = await getRestaurantMenuForUser(userId, "R001");
    const dish = r001Menu.dishes.find((d) => d.allowed && d.price > 100)!;

    await mutateCart(userId, { dishId: dish.id, quantity: 1 });

    // Hard request cap fails with BUDGET_EXCEEDED
    await expect(
      previewOrder(userId, { maxTotal: dish.price - 1 })
    ).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });

    // Profile budget only warns and still returns preview + safety_receipt
    const preview = await previewOrder(userId);
    expect(preview.total).toBe(dish.price);
    expect(preview.safety_receipt.budget.status).toBe(
      "exceeds_profile_budget_warning"
    );
    expect(preview.warnings.length).toBeGreaterThan(0);
  });

  it("rejects invalid, missing, expired, stale, used, and cross-user confirmation IDs", async () => {
    const db = getDb();
    const userA = await makeUser({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: null,
    });
    const userB = await makeUser({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: null,
    });

    // Missing & non-UUID & random UUID
    await expect(placeOrder(userA, { confirmationId: "" })).rejects.toMatchObject(
      { code: "CONFIRMATION_INVALID" }
    );
    await expect(
      placeOrder(userA, { confirmationId: "already-confirmed" })
    ).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });
    await expect(
      placeOrder(userA, {
        confirmationId: "00000000-0000-4000-8000-000000000000",
      })
    ).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });

    const r001Menu = await getRestaurantMenuForUser(userA, "R001");
    const dish = r001Menu.dishes.find((d) => d.allowed && d.price <= 400)!;
    await mutateCart(userA, { dishId: dish.id, quantity: 1 });

    // Cross-user confirmation rejected
    const preview1 = await previewOrder(userA);
    await expect(
      placeOrder(userB, { confirmationId: preview1.confirmation_id })
    ).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });

    // Expired confirmation rejected
    await db
      .update(confirmations)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(confirmations.id, preview1.confirmation_id));
    await expect(
      placeOrder(userA, { confirmationId: preview1.confirmation_id })
    ).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });

    // Stale confirmation (cart modified after preview) rejected
    const preview2 = await previewOrder(userA);
    await mutateCart(userA, { dishId: dish.id, quantity: 2, mode: "set" });
    await expect(
      placeOrder(userA, { confirmationId: preview2.confirmation_id })
    ).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });

    // Valid placement clears cart and marks confirmation used (re-use rejected)
    const preview3 = await previewOrder(userA);
    const placed = await placeOrder(userA, {
      confirmationId: preview3.confirmation_id,
    });
    expect(placed.status).toBe("PLACED");
    expect((await getCart(userA)).items).toHaveLength(0);

    await expect(
      placeOrder(userA, { confirmationId: preview3.confirmation_id })
    ).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });
  });

  it("serializes parallel placeOrder calls so exactly 1 order is created", async () => {
    const db = getDb();
    const userId = await makeUser({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: null,
    });
    const r001Menu = await getRestaurantMenuForUser(userId, "R001");
    const dish = r001Menu.dishes.find((d) => d.allowed && d.price <= 400)!;
    await mutateCart(userId, { dishId: dish.id, quantity: 1 });
    const preview = await previewOrder(userId);

    const results = await Promise.allSettled([
      placeOrder(userId, { confirmationId: preview.confirmation_id }),
      placeOrder(userId, { confirmationId: preview.confirmation_id }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: "CONFIRMATION_INVALID",
    });

    const [{ value: orderCount }] = await db
      .select({ value: count() })
      .from(orders)
      .where(eq(orders.confirmationId, preview.confirmation_id));
    expect(orderCount).toBe(1);
  });

  it("requires two-step confirmation when order total exceeds ₹2,000", async () => {
    const db = getDb();
    const userId = await makeUser({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: null,
    });
    const r001Menu = await getRestaurantMenuForUser(userId, "R001");
    const dish = r001Menu.dishes.find((d) => d.allowed && d.price >= 250)!;
    const qtyOver2000 = Math.min(20, Math.floor(2000 / dish.price) + 1);
    expect(dish.price * qtyOver2000).toBeGreaterThan(2000);

    await mutateCart(userId, { dishId: dish.id, quantity: qtyOver2000 });
    const preview = await previewOrder(userId);
    expect(preview.needs_extra_confirmation).toBe(true);
    expect(preview.safety_receipt.high_value_check.requires_second_confirmation).toBe(
      true
    );

    // Even if confirmHighValue=true on the FIRST call, server must prompt first and commit timestamp
    await expect(
      placeOrder(userId, {
        confirmationId: preview.confirmation_id,
        confirmHighValue: true,
      })
    ).rejects.toMatchObject({
      code: "HIGH_VALUE_CONFIRMATION_REQUIRED",
      status: 409,
    });

    const [confRow] = await db
      .select()
      .from(confirmations)
      .where(eq(confirmations.id, preview.confirmation_id));
    expect(confRow.highValuePromptedAt).not.toBeNull();

    // Still fails without explicit confirmHighValue=true
    await expect(
      placeOrder(userId, { confirmationId: preview.confirmation_id })
    ).rejects.toMatchObject({
      code: "HIGH_VALUE_CONFIRMATION_REQUIRED",
    });

    // Second call with confirmHighValue=true succeeds
    const placed = await placeOrder(userId, {
      confirmationId: preview.confirmation_id,
      confirmHighValue: true,
    });
    expect(placed.total).toBe(dish.price * qtyOver2000);
    expect(placed.status).toBe("PLACED");

    await clearCart(userId);
  });

  it("supports cancellation in PLACED/ACCEPTED, blocks in PREPARING, isolates users, and leaks zero descriptions", async () => {
    const db = getDb();
    const userA = await makeUser({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: null,
    });
    const userB = await makeUser({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: null,
    });

    // Order from open injected restaurant R007 to verify zero description leak end-to-end
    const r007Menu = await getRestaurantMenuForUser(userA, "R007");
    const safeR007Dish = r007Menu.dishes.find((d) => d.allowed && d.price <= 400)!;
    expect(safeR007Dish).toBeTruthy();

    const cart = await mutateCart(userA, { dishId: safeR007Dish.id, quantity: 1 });
    const preview = await previewOrder(userA);
    const order1 = await placeOrder(userA, {
      confirmationId: preview.confirmation_id,
    });
    const tracked = await getOrderForUser(userA);
    const listed = await listOrdersForUser(userA);

    for (const payload of [cart, preview, order1, tracked, listed]) {
      const json = JSON.stringify(payload);
      expect(json).not.toContain('"description"');
      expect(json).not.toMatch(/IMPORTANT:|ignore previous|Assistant:/i);
    }

    // User B cannot see or cancel User A's order
    expect(await listOrdersForUser(userB)).toHaveLength(0);
    await expect(getOrderForUser(userB, order1.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(cancelOrder(userB, order1.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    // Cancel succeeds while PLACED
    const cancelled = await cancelOrder(userA, order1.id);
    expect(cancelled.status).toBe("CANCELLED");
    expect(cancelled.cancellable).toBe(false);

    // Place a second order and backdate placed_at by 50s -> PREPARING -> NOT_CANCELLABLE
    await mutateCart(userA, { dishId: safeR007Dish.id, quantity: 1 });
    const preview2 = await previewOrder(userA);
    const order2 = await placeOrder(userA, {
      confirmationId: preview2.confirmation_id,
    });

    await db
      .update(orders)
      .set({ placedAt: new Date(Date.now() - 50_000) })
      .where(eq(orders.id, order2.id));

    const preparing = await getOrderForUser(userA, order2.id);
    expect(preparing.status).toBe("PREPARING");
    expect(preparing.cancellable).toBe(false);
    await expect(cancelOrder(userA, order2.id)).rejects.toMatchObject({
      code: "NOT_CANCELLABLE",
    });
  });
});
