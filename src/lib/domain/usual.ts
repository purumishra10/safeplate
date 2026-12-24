import { eq, inArray } from "drizzle-orm";
import { getUserProfile } from "@/lib/auth/service";
import { getDb } from "@/lib/db/client";
import { dishes, restaurants } from "@/lib/db/schema";
import { mutateCart } from "./cart";
import { previewOrder, type PreviewOrderResult } from "./confirm";
import { DomainError, type ErrorCode } from "./errors";
import {
  checkDish,
  mergeConstraints,
  primaryGuardError,
  type GuardDish,
  type GuardOptions,
} from "./guard";
import { listOrdersForUser } from "./orders";
import { SAFE_RESTAURANT_COLUMNS, toSafeRestaurant } from "./search";

export interface UsualOrderItem {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
  allowed: boolean;
  blocked_reasons: string[];
  warnings: string[];
}

export interface UsualOrderView {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    is_open: boolean;
  };
  items: UsualOrderItem[];
  total: number;
  order_count: number;
  last_ordered_at: string;
  safety_ok: boolean;
  blocked_reasons: string[];
  warnings: string[];
  primary_error_code?: ErrorCode;
}

export async function getUsualOrderForUser(
  userId: string,
  options?: GuardOptions & { simSpeed?: number }
): Promise<UsualOrderView | null> {
  const profile = await getUserProfile(userId);
  if (!profile) {
    throw new DomainError("NOT_FOUND", "Profile not found for user", 404);
  }

  const allOrders = await listOrdersForUser(userId, {
    now: options?.now,
    simSpeed: options?.simSpeed,
  });
  const delivered = allOrders.filter((o) => o.status === "DELIVERED");
  if (delivered.length === 0) return null;

  // Group delivered orders by canonical restaurant + sorted dish_id:quantity signature
  const groups = new Map<
    string,
    {
      count: number;
      latestPlacedAt: string;
      latestOrder: (typeof delivered)[number];
    }
  >();

  for (const order of delivered) {
    const sortedItems = [...order.items].sort((a, b) =>
      a.dish_id.localeCompare(b.dish_id)
    );
    const sig = `${order.restaurant.id}|${sortedItems
      .map((i) => `${i.dish_id}:${i.quantity}`)
      .join(",")}`;

    const existing = groups.get(sig);
    if (!existing) {
      groups.set(sig, {
        count: 1,
        latestPlacedAt: order.placed_at,
        latestOrder: order,
      });
    } else {
      existing.count += 1;
      if (
        new Date(order.placed_at).getTime() >
        new Date(existing.latestPlacedAt).getTime()
      ) {
        existing.latestPlacedAt = order.placed_at;
        existing.latestOrder = order;
      }
    }
  }

  // Rank by highest order_count, tie-broken by most recent placed_at
  const ranked = Array.from(groups.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return (
      new Date(b.latestPlacedAt).getTime() -
      new Date(a.latestPlacedAt).getTime()
    );
  });

  const winner = ranked[0];
  const baseOrder = winner.latestOrder;
  const db = getDb();

  // Re-fetch live restaurant (NEVER select description) and dish data
  const [restaurantRow] = await db
    .select(SAFE_RESTAURANT_COLUMNS)
    .from(restaurants)
    .where(eq(restaurants.id, baseOrder.restaurant.id))
    .limit(1);

  const dishIds = baseOrder.items.map((i) => i.dish_id);
  const dishRows =
    dishIds.length > 0
      ? await db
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
          .where(inArray(dishes.id, dishIds))
      : [];

  const dishMap = new Map<string, GuardDish>(dishRows.map((d) => [d.id, d]));
  const constraints = mergeConstraints(profile);

  const blockedSet = new Set<string>();
  const warningSet = new Set<string>();
  let safetyOk = true;
  let primaryErrorCode: ErrorCode | undefined;

  if (!restaurantRow) {
    safetyOk = false;
    primaryErrorCode = "NOT_FOUND";
    blockedSet.add(
      `Restaurant "${baseOrder.restaurant.name}" is no longer available.`
    );
  }

  const safeRestaurant = restaurantRow ? toSafeRestaurant(restaurantRow) : null;

  const usualItems: UsualOrderItem[] = baseOrder.items.map((item) => {
    const liveDish = dishMap.get(item.dish_id);
    if (!liveDish || !safeRestaurant) {
      safetyOk = false;
      if (!primaryErrorCode) primaryErrorCode = "NOT_FOUND";
      const reason = !liveDish
        ? `Dish "${item.name}" is no longer on the menu.`
        : `Restaurant "${baseOrder.restaurant.name}" is no longer available.`;
      blockedSet.add(reason);
      return {
        dish_id: item.dish_id,
        name: item.name,
        quantity: item.quantity,
        unit_price: item.unit_price,
        line_total: item.unit_price * item.quantity,
        veg_type: "unknown",
        jain_friendly: false,
        allergens: [],
        allowed: false,
        blocked_reasons: [reason],
        warnings: [],
      };
    }

    const guard = checkDish(liveDish, safeRestaurant, constraints, options);
    const reasons = guard.reasons.map((r) => r.message);
    if (!guard.allowed) {
      safetyOk = false;
      const primary = primaryGuardError(guard);
      if (primary && !primaryErrorCode) {
        primaryErrorCode = primary.code;
      }
      for (const msg of reasons) blockedSet.add(msg);
    }
    for (const w of guard.warnings) warningSet.add(w);

    return {
      dish_id: liveDish.id,
      name: liveDish.name,
      quantity: item.quantity,
      unit_price: liveDish.price,
      line_total: liveDish.price * item.quantity,
      veg_type: liveDish.vegType,
      jain_friendly: liveDish.jainFriendly,
      allergens: [...liveDish.allergens],
      allowed: guard.allowed,
      blocked_reasons: reasons,
      warnings: [...guard.warnings],
    };
  });

  const total = usualItems.reduce((sum, i) => sum + i.line_total, 0);

  return {
    restaurant: safeRestaurant
      ? {
          id: safeRestaurant.id,
          name: safeRestaurant.name,
          city: safeRestaurant.city,
          cuisine: safeRestaurant.cuisine,
          is_open: safeRestaurant.isOpen,
        }
      : {
          id: baseOrder.restaurant.id,
          name: baseOrder.restaurant.name,
          city: baseOrder.restaurant.city,
          cuisine: baseOrder.restaurant.cuisine,
          is_open: false,
        },
    items: usualItems,
    total,
    order_count: winner.count,
    last_ordered_at: winner.latestPlacedAt,
    safety_ok: safetyOk,
    blocked_reasons: Array.from(blockedSet),
    warnings: Array.from(warningSet),
    ...(primaryErrorCode ? { primary_error_code: primaryErrorCode } : {}),
  };
}

export async function previewUsualOrderForUser(
  userId: string,
  options?: GuardOptions & { simSpeed?: number }
): Promise<{ usual: UsualOrderView; preview: PreviewOrderResult }> {
  const usual = await getUsualOrderForUser(userId, options);
  if (!usual) {
    throw new DomainError(
      "NOT_FOUND",
      "No delivered orders found yet to build your usual.",
      404
    );
  }

  if (!usual.safety_ok) {
    const code: ErrorCode = usual.primary_error_code ?? "VALIDATION";
    throw new DomainError(
      code,
      `Your usual order cannot be re-ordered under your current safety profile: ${usual.blocked_reasons.join("; ")}`,
      400,
      {
        blocked_reasons: usual.blocked_reasons,
        restaurant_id: usual.restaurant.id,
      }
    );
  }

  // Load items into cart via domain mutateCart (re-checks every guard rule)
  for (let idx = 0; idx < usual.items.length; idx++) {
    const item = usual.items[idx];
    await mutateCart(
      userId,
      {
        dishId: item.dish_id,
        quantity: item.quantity,
        mode: "set",
        replaceCart: idx === 0,
      },
      options
    );
  }

  // Always return a preview requiring explicit confirmation — NEVER auto-place
  const preview = await previewOrder(userId, {}, options);
  return { usual, preview };
}
