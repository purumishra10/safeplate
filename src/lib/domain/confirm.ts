import { asc, eq } from "drizzle-orm";
import { getUserProfile } from "@/lib/auth/service";
import { getDb } from "@/lib/db/client";
import {
  cartItems,
  carts,
  confirmations,
  dishes,
  restaurants,
  type AddressSnapshot,
} from "@/lib/db/schema";
import { computeCartHash, type CartRestaurantSummary } from "./cart";
import type { Diet } from "./constants";
import { DomainError } from "./errors";
import { calculateDeliveryEta } from "./eta";
import {
  checkDish,
  checkOrderBudget,
  isRestaurantOpenNow,
  mergeConstraints,
  primaryGuardError,
  type GuardDish,
  type GuardOptions,
} from "./guard";
import {
  buildSafetyReceipt,
  HIGH_VALUE_THRESHOLD,
  type SafetyReceipt,
  type SafetyReceiptInputItem,
} from "./receipt";
import { SAFE_RESTAURANT_COLUMNS, toSafeRestaurant } from "./search";

export const CONFIRMATION_TTL_MS = 10 * 60 * 1000; // 10 minutes

export interface PreviewOrderInput {
  maxTotal?: number;
  diet?: Diet;
  excludeAllergens?: string[];
}

export interface PreviewOrderItem {
  dish_id: string;
  name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
}

export interface PreviewOrderResult {
  confirmation_id: string;
  expires_at: string;
  restaurant: CartRestaurantSummary;
  items: PreviewOrderItem[];
  total: number;
  eta_minutes: number;
  prep_minutes: number;
  travel_minutes: number;
  distance_km: number;
  address: AddressSnapshot;
  needs_extra_confirmation: boolean;
  warnings: string[];
  safety_receipt: SafetyReceipt;
}

export async function previewOrder(
  userId: string,
  input: PreviewOrderInput = {},
  options?: GuardOptions
): Promise<PreviewOrderResult> {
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
    throw new DomainError(
      "VALIDATION",
      "Your cart is empty. Add at least one dish before previewing.",
      400
    );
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
  const constraints = mergeConstraints(profile, {
    diet: input.diet,
    maxTotal: input.maxTotal ?? null,
    excludeAllergens: input.excludeAllergens,
  });

  const receiptItems: SafetyReceiptInputItem[] = [];
  const warningSet = new Set<string>();
  let total = 0;

  for (const row of itemRows) {
    const dish: GuardDish = {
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
    };

    const guard = checkDish(dish, safeRestaurant, constraints, options);
    if (!guard.allowed) {
      const primary = primaryGuardError(guard)!;
      throw new DomainError(primary.code, primary.message, 400, {
        dish_id: dish.id,
        restaurant_id: safeRestaurant.id,
        reasons: guard.reasons,
      });
    }

    for (const w of guard.warnings) {
      warningSet.add(w);
    }

    total += row.price * row.quantity;
    receiptItems.push({ dish, quantity: row.quantity, guard });
  }

  const budgetCheck = checkOrderBudget(total, constraints);
  if (!budgetCheck.allowed) {
    throw new DomainError(
      "BUDGET_EXCEEDED",
      budgetCheck.reason || "Order total exceeds budget cap",
      400,
      {
        total,
        max_total: constraints.requestBudget,
      }
    );
  }
  if (budgetCheck.warning) {
    warningSet.add(budgetCheck.warning);
  }

  const eta = calculateDeliveryEta(
    itemRows.map((i) => i.prepMinutes),
    { lat: safeRestaurant.lat, lng: safeRestaurant.lng },
    { lat: profile.lat, lng: profile.lng }
  );

  const cartHash = computeCartHash(
    safeRestaurant.id,
    itemRows.map((r) => ({
      dishId: r.dishId,
      quantity: r.quantity,
      unitPrice: r.price,
    }))
  );

  const address: AddressSnapshot = {
    city: profile.city,
    addressText: profile.addressText,
    lat: profile.lat,
    lng: profile.lng,
  };

  const now = options?.now ?? new Date();
  const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS);

  const [created] = await db
    .insert(confirmations)
    .values({
      userId,
      cartVersion: cartRow.version,
      cartHash,
      total,
      address,
      expiresAt,
      usedAt: null,
      highValuePromptedAt: null,
    })
    .returning({ id: confirmations.id, expiresAt: confirmations.expiresAt });

  const menuDishes = await db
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
    .where(eq(dishes.restaurantId, safeRestaurant.id));

  const openStatus = isRestaurantOpenNow(safeRestaurant, options);
  const safetyReceipt = buildSafetyReceipt({
    profileDiet: profile.diet,
    constraints,
    restaurant: safeRestaurant,
    isRestaurantOpenNow: openStatus.open,
    items: receiptItems,
    total,
    eta,
    now,
    menuDishes,
    guardOptions: options,
  });

  const previewItems: PreviewOrderItem[] = itemRows.map((row) => ({
    dish_id: row.dishId,
    name: row.name,
    unit_price: row.price,
    quantity: row.quantity,
    line_total: row.price * row.quantity,
    prep_minutes: row.prepMinutes,
    veg_type: row.vegType,
    jain_friendly: row.jainFriendly,
    allergens: [...row.allergens],
  }));

  return {
    confirmation_id: created.id,
    expires_at: created.expiresAt.toISOString(),
    restaurant: {
      id: safeRestaurant.id,
      name: safeRestaurant.name,
      city: safeRestaurant.city,
      cuisine: safeRestaurant.cuisine,
      is_open: safeRestaurant.isOpen,
      open_hours: safeRestaurant.openHours,
    },
    items: previewItems,
    total,
    eta_minutes: eta.etaMinutes,
    prep_minutes: eta.prepMinutes,
    travel_minutes: eta.travelMinutes,
    distance_km: eta.distanceKm,
    address,
    needs_extra_confirmation: total > HIGH_VALUE_THRESHOLD,
    warnings: Array.from(warningSet),
    safety_receipt: safetyReceipt,
  };
}
