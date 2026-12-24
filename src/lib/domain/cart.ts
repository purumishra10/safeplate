import crypto from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { getUserProfile } from "@/lib/auth/service";
import { getDb } from "@/lib/db/client";
import { cartItems, carts, dishes, restaurants } from "@/lib/db/schema";
import type { Diet } from "./constants";
import { DomainError } from "./errors";
import { calculateDeliveryEta } from "./eta";
import {
  checkDish,
  mergeConstraints,
  primaryGuardError,
  type GuardOptions,
} from "./guard";
import { SAFE_RESTAURANT_COLUMNS, toSafeRestaurant } from "./search";

export const MAX_ITEM_QUANTITY = 20;

export interface CartHashItem {
  dishId: string;
  quantity: number;
  unitPrice: number;
}

export interface CartRestaurantSummary {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  is_open: boolean;
  open_hours: string;
}

export interface CartItemView {
  dish_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
  warnings: string[];
}

export interface CartView {
  restaurant: CartRestaurantSummary | null;
  items: CartItemView[];
  total: number;
  item_count: number;
  eta_minutes: number | null;
  prep_minutes: number | null;
  travel_minutes: number | null;
  distance_km: number | null;
  version: number;
  cart_hash: string;
}

export interface MutateCartInput {
  dishId: string;
  quantity?: number;
  mode?: "add" | "set";
  replaceCart?: boolean;
  diet?: Diet;
  excludeAllergens?: string[];
}

export function computeCartHash(
  restaurantId: string,
  items: readonly CartHashItem[]
): string {
  const sorted = [...items].sort((a, b) => a.dishId.localeCompare(b.dishId));
  const canonical = `${restaurantId}|${sorted
    .map((item) => `${item.dishId}:${item.quantity}:${item.unitPrice}`)
    .join(",")}`;
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

export async function getCart(
  userId: string,
  options?: GuardOptions
): Promise<CartView> {
  const profile = await getUserProfile(userId);
  if (!profile) {
    throw new DomainError("NOT_FOUND", "Profile not found for user", 404);
  }

  const db = getDb();
  const [cartRow] = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, userId))
    .limit(1);

  const itemRows = await db
    .select({
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
      restaurantId: dishes.restaurantId,
      name: dishes.name,
      vegType: dishes.vegType,
      jainFriendly: dishes.jainFriendly,
      spiceLevel: dishes.spiceLevel,
      allergens: dishes.allergens,
      price: dishes.price,
      prepMinutes: dishes.prepMinutes,
      rating: dishes.rating,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.userId, userId))
    .orderBy(asc(cartItems.dishId));

  if (!cartRow || !cartRow.restaurantId || itemRows.length === 0) {
    return {
      restaurant: null,
      items: [],
      total: 0,
      item_count: 0,
      eta_minutes: null,
      prep_minutes: null,
      travel_minutes: null,
      distance_km: null,
      version: cartRow?.version ?? 1,
      cart_hash: "",
    };
  }

  const [restaurantRow] = await db
    .select(SAFE_RESTAURANT_COLUMNS)
    .from(restaurants)
    .where(eq(restaurants.id, cartRow.restaurantId))
    .limit(1);

  if (!restaurantRow) {
    throw new DomainError("NOT_FOUND", "Cart restaurant not found", 404);
  }

  const safeRestaurant = toSafeRestaurant(restaurantRow);
  const constraints = mergeConstraints(profile);
  const eta = calculateDeliveryEta(
    itemRows.map((i) => i.prepMinutes),
    { lat: safeRestaurant.lat, lng: safeRestaurant.lng },
    { lat: profile.lat, lng: profile.lng }
  );

  let total = 0;
  let itemCount = 0;

  const items: CartItemView[] = itemRows.map((row) => {
    const lineTotal = row.price * row.quantity;
    total += lineTotal;
    itemCount += row.quantity;

    const guard = checkDish(
      {
        id: row.dishId,
        restaurantId: row.restaurantId,
        name: row.name,
        vegType: row.vegType,
        jainFriendly: row.jainFriendly,
        spiceLevel: row.spiceLevel,
        allergens: row.allergens,
        price: row.price,
        prepMinutes: row.prepMinutes,
        rating: row.rating,
      },
      safeRestaurant,
      constraints,
      options
    );

    const warnings = [
      ...guard.warnings,
      ...guard.reasons.map((r) => r.message),
    ];

    return {
      dish_id: row.dishId,
      name: row.name,
      veg_type: row.vegType,
      jain_friendly: row.jainFriendly,
      spice_level: row.spiceLevel,
      allergens: [...row.allergens],
      unit_price: row.price,
      quantity: row.quantity,
      line_total: lineTotal,
      prep_minutes: row.prepMinutes,
      warnings,
    };
  });

  const cartHash = computeCartHash(
    safeRestaurant.id,
    itemRows.map((r) => ({
      dishId: r.dishId,
      quantity: r.quantity,
      unitPrice: r.price,
    }))
  );

  return {
    restaurant: {
      id: safeRestaurant.id,
      name: safeRestaurant.name,
      city: safeRestaurant.city,
      cuisine: safeRestaurant.cuisine,
      is_open: safeRestaurant.isOpen,
      open_hours: safeRestaurant.openHours,
    },
    items,
    total,
    item_count: itemCount,
    eta_minutes: eta.etaMinutes,
    prep_minutes: eta.prepMinutes,
    travel_minutes: eta.travelMinutes,
    distance_km: eta.distanceKm,
    version: cartRow.version,
    cart_hash: cartHash,
  };
}

export async function mutateCart(
  userId: string,
  input: MutateCartInput,
  options?: GuardOptions
): Promise<CartView> {
  const dishId = input.dishId.trim();
  const mode = input.mode ?? "add";
  const quantity = input.quantity ?? 1;

  if (!dishId) {
    throw new DomainError("VALIDATION", "dish_id is required", 400);
  }
  if (!Number.isInteger(quantity)) {
    throw new DomainError("VALIDATION", "quantity must be an integer", 400);
  }
  if (mode === "add" && (quantity < 1 || quantity > MAX_ITEM_QUANTITY)) {
    throw new DomainError(
      "VALIDATION",
      `quantity must be between 1 and ${MAX_ITEM_QUANTITY} when adding`,
      400
    );
  }
  if (mode === "set" && (quantity < 0 || quantity > MAX_ITEM_QUANTITY)) {
    throw new DomainError(
      "VALIDATION",
      `quantity must be between 0 and ${MAX_ITEM_QUANTITY} when setting`,
      400
    );
  }

  const profile = await getUserProfile(userId);
  if (!profile) {
    throw new DomainError("NOT_FOUND", "Profile not found for user", 404);
  }

  const db = getDb();

  // Removal path: mode === "set" && quantity === 0
  if (mode === "set" && quantity === 0) {
    await db.transaction(async (tx) => {
      const [cartRow] = await tx
        .select()
        .from(carts)
        .where(eq(carts.userId, userId))
        .for("update");

      if (!cartRow) return;

      const deleted = await tx
        .delete(cartItems)
        .where(and(eq(cartItems.userId, userId), eq(cartItems.dishId, dishId)))
        .returning({ dishId: cartItems.dishId });

      if (deleted.length === 0) return;

      const remaining = await tx
        .select({ dishId: cartItems.dishId })
        .from(cartItems)
        .where(eq(cartItems.userId, userId));

      await tx
        .update(carts)
        .set({
          restaurantId: remaining.length === 0 ? null : cartRow.restaurantId,
          version: cartRow.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(carts.userId, userId));
    });

    return getCart(userId, options);
  }

  // Add or set >= 1: fetch dish & safe restaurant and enforce safety guard
  const [dishRow] = await db
    .select({
      id: dishes.id,
      restaurantId: dishes.restaurantId,
      name: dishes.name,
      vegType: dishes.vegType,
      jainFriendly: dishes.jainFriendly,
      spiceLevel: dishes.spiceLevel,
      allergens: dishes.allergens,
      price: dishes.price,
      prepMinutes: dishes.prepMinutes,
      rating: dishes.rating,
    })
    .from(dishes)
    .where(eq(dishes.id, dishId))
    .limit(1);

  if (!dishRow) {
    throw new DomainError("NOT_FOUND", `Dish "${dishId}" was not found`, 404);
  }

  const [restaurantRow] = await db
    .select(SAFE_RESTAURANT_COLUMNS)
    .from(restaurants)
    .where(eq(restaurants.id, dishRow.restaurantId))
    .limit(1);

  if (!restaurantRow) {
    throw new DomainError(
      "NOT_FOUND",
      `Restaurant "${dishRow.restaurantId}" was not found`,
      404
    );
  }

  const safeRestaurant = toSafeRestaurant(restaurantRow);
  const constraints = mergeConstraints(profile, {
    diet: input.diet,
    excludeAllergens: input.excludeAllergens,
  });
  const guard = checkDish(dishRow, safeRestaurant, constraints, options);

  if (!guard.allowed) {
    const primary = primaryGuardError(guard)!;
    throw new DomainError(primary.code, primary.message, 400, {
      dish_id: dishRow.id,
      restaurant_id: safeRestaurant.id,
      reasons: guard.reasons,
    });
  }

  await db.transaction(async (tx) => {
    await tx
      .insert(carts)
      .values({ userId, restaurantId: null, version: 1 })
      .onConflictDoNothing({ target: carts.userId });

    const [cartRow] = await tx
      .select()
      .from(carts)
      .where(eq(carts.userId, userId))
      .for("update");

    const existingItems = await tx
      .select({
        dishId: cartItems.dishId,
        quantity: cartItems.quantity,
      })
      .from(cartItems)
      .where(eq(cartItems.userId, userId));

    let replaced = false;
    if (
      cartRow.restaurantId &&
      cartRow.restaurantId !== dishRow.restaurantId &&
      existingItems.length > 0
    ) {
      if (!input.replaceCart) {
        throw new DomainError(
          "CART_CONFLICT",
          `Your cart already contains items from restaurant ${cartRow.restaurantId}. Pass replace_cart=true to replace it.`,
          409,
          {
            current_restaurant_id: cartRow.restaurantId,
            requested_restaurant_id: dishRow.restaurantId,
          }
        );
      }
      await tx.delete(cartItems).where(eq(cartItems.userId, userId));
      replaced = true;
    }

    const existingQty = replaced
      ? 0
      : (existingItems.find((i) => i.dishId === dishRow.id)?.quantity ?? 0);
    const newQty = mode === "add" ? existingQty + quantity : quantity;

    if (newQty < 1 || newQty > MAX_ITEM_QUANTITY) {
      throw new DomainError(
        "VALIDATION",
        `Quantity per dish must be between 1 and ${MAX_ITEM_QUANTITY} (requested total: ${newQty})`,
        400
      );
    }

    await tx
      .insert(cartItems)
      .values({ userId, dishId: dishRow.id, quantity: newQty })
      .onConflictDoUpdate({
        target: [cartItems.userId, cartItems.dishId],
        set: { quantity: newQty },
      });

    await tx
      .update(carts)
      .set({
        restaurantId: dishRow.restaurantId,
        version: cartRow.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(carts.userId, userId));
  });

  return getCart(userId, options);
}

export async function clearCart(
  userId: string,
  options?: GuardOptions
): Promise<CartView> {
  const profile = await getUserProfile(userId);
  if (!profile) {
    throw new DomainError("NOT_FOUND", "Profile not found for user", 404);
  }

  const db = getDb();
  await db.transaction(async (tx) => {
    const [cartRow] = await tx
      .select()
      .from(carts)
      .where(eq(carts.userId, userId))
      .for("update");

    if (!cartRow) return;

    await tx.delete(cartItems).where(eq(cartItems.userId, userId));
    await tx
      .update(carts)
      .set({
        restaurantId: null,
        version: cartRow.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(carts.userId, userId));
  });

  return getCart(userId, options);
}
