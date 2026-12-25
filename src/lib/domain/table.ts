import crypto from "node:crypto";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { getUserProfile } from "@/lib/auth/service";
import { getDb } from "@/lib/db/client";
import {
  confirmations,
  dishes,
  orderItems,
  orders,
  profiles,
  restaurants,
  tableItems,
  tableSessions,
  type AddressSnapshot,
} from "@/lib/db/schema";
import { computeCartHash, MAX_ITEM_QUANTITY } from "./cart";
import { normalizeAllergens, type Diet } from "./constants";
import { DomainError } from "./errors";
import { calculateDeliveryEta } from "./eta";
import {
  checkDish,
  isRestaurantOpenNow,
  mergeConstraints,
  primaryGuardError,
  type GuardDish,
  type GuardOptions,
} from "./guard";
import {
  getOrderForUser,
  isValidUuid,
  type OrderView,
} from "./orders";
import { HIGH_VALUE_THRESHOLD } from "./receipt";
import {
  SAFE_RESTAURANT_COLUMNS,
  toSafeRestaurant,
  type MenuDishResult,
} from "./search";

const TABLE_CODE_BYTES = 4; // 8 uppercase hex characters

export interface TableItemView {
  id: string;
  diner_name: string;
  diner_diet: Diet;
  diner_allergens: string[];
  dish_id: string;
  dish_name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  dish_allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  safety_ok: boolean;
  blocked_reasons: string[];
  warnings: string[];
}

export interface TableSessionSummary {
  id: string;
  code: string;
  restaurant_id: string;
  restaurant_name: string;
  city: string;
  status: "OPEN" | "ORDERED";
  item_count: number;
  total: number;
  order_id: string | null;
  created_at: string;
}

export interface TableSessionView {
  id: string;
  code: string;
  status: "OPEN" | "ORDERED";
  is_host: boolean;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    rating: number;
    open_hours: string;
    is_open: boolean;
    is_open_now: boolean;
    distance_km: number;
    travel_minutes: number;
  };
  items: TableItemView[];
  total: number;
  item_count: number;
  eta_minutes: number | null;
  all_items_safe: boolean;
  needs_extra_confirmation: boolean;
  high_value_prompted: boolean;
  order: OrderView | null;
  diner_filter: {
    diet: Diet;
    allergens: string[];
  };
  menu: MenuDishResult[];
  created_at: string;
}

function generateTableCode(): string {
  return crypto.randomBytes(TABLE_CODE_BYTES).toString("hex").toUpperCase();
}

export function normalizeTableCode(code: string): string {
  return code.trim().toUpperCase();
}

export async function createTableSession(
  hostUserId: string,
  restaurantId: string,
  options?: GuardOptions
): Promise<TableSessionView> {
  const profile = await getUserProfile(hostUserId);
  if (!profile) {
    throw new DomainError("NOT_FOUND", "Profile not found for host", 404);
  }

  const trimmedRestId = restaurantId.trim();
  if (!trimmedRestId) {
    throw new DomainError("VALIDATION", "restaurant_id is required", 400);
  }

  const db = getDb();
  const [restaurantRow] = await db
    .select(SAFE_RESTAURANT_COLUMNS)
    .from(restaurants)
    .where(eq(restaurants.id, trimmedRestId))
    .limit(1);

  if (!restaurantRow) {
    throw new DomainError(
      "NOT_FOUND",
      `Restaurant "${trimmedRestId}" was not found`,
      404
    );
  }

  const safeRestaurant = toSafeRestaurant(restaurantRow);
  if (
    safeRestaurant.city.trim().toLowerCase() !==
    profile.city.trim().toLowerCase()
  ) {
    throw new DomainError(
      "VALIDATION",
      `Restaurant ${safeRestaurant.name} is in ${safeRestaurant.city}, not your profile city (${profile.city}).`,
      400
    );
  }

  const openStatus = isRestaurantOpenNow(safeRestaurant, options);
  if (!openStatus.open) {
    throw new DomainError(
      "RESTAURANT_CLOSED",
      openStatus.reason || `${safeRestaurant.name} is currently closed.`,
      400
    );
  }

  let createdCode = "";
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = generateTableCode();
    try {
      await db.insert(tableSessions).values({
        code: candidate,
        hostUserId,
        restaurantId: safeRestaurant.id,
        status: "OPEN",
        highValuePromptedAt: null,
        orderId: null,
      });
      createdCode = candidate;
      break;
    } catch (err) {
      if (attempt === 4) throw err;
    }
  }

  return getTableSessionByCode(createdCode, hostUserId, undefined, options);
}

export async function listHostTableSessions(
  hostUserId: string
): Promise<TableSessionSummary[]> {
  const db = getDb();
  const sessions = await db
    .select()
    .from(tableSessions)
    .where(eq(tableSessions.hostUserId, hostUserId))
    .orderBy(desc(tableSessions.createdAt))
    .limit(20);

  if (sessions.length === 0) return [];

  const restIds = Array.from(new Set(sessions.map((s) => s.restaurantId)));
  const sessionIds = sessions.map((s) => s.id);

  const [restRows, itemRows] = await Promise.all([
    db
      .select(SAFE_RESTAURANT_COLUMNS)
      .from(restaurants)
      .where(inArray(restaurants.id, restIds)),
    db
      .select({
        sessionId: tableItems.sessionId,
        quantity: tableItems.quantity,
        price: dishes.price,
      })
      .from(tableItems)
      .innerJoin(dishes, eq(tableItems.dishId, dishes.id))
      .where(inArray(tableItems.sessionId, sessionIds)),
  ]);

  const restMap = new Map(restRows.map((r) => [r.id, r]));
  const stats = new Map<string, { itemCount: number; total: number }>();
  for (const row of itemRows) {
    const curr = stats.get(row.sessionId) ?? { itemCount: 0, total: 0 };
    curr.itemCount += row.quantity;
    curr.total += row.price * row.quantity;
    stats.set(row.sessionId, curr);
  }

  return sessions.map((s) => {
    const rest = restMap.get(s.restaurantId);
    const st = stats.get(s.id) ?? { itemCount: 0, total: 0 };
    return {
      id: s.id,
      code: s.code,
      restaurant_id: s.restaurantId,
      restaurant_name: rest?.name ?? s.restaurantId,
      city: rest?.city ?? "",
      status: s.status as "OPEN" | "ORDERED",
      item_count: st.itemCount,
      total: st.total,
      order_id: s.orderId,
      created_at: s.createdAt.toISOString(),
    };
  });
}

export async function getTableSessionByCode(
  rawCode: string,
  viewerUserId?: string | null,
  dinerFilter?: { diet?: Diet; allergens?: string[] },
  options?: GuardOptions
): Promise<TableSessionView> {
  const code = normalizeTableCode(rawCode);
  if (!code) {
    throw new DomainError("NOT_FOUND", "Table code is required", 404);
  }

  const db = getDb();
  const [session] = await db
    .select()
    .from(tableSessions)
    .where(eq(tableSessions.code, code))
    .limit(1);

  if (!session) {
    throw new DomainError("NOT_FOUND", `Table "${code}" was not found`, 404);
  }

  const [restaurantRow, hostProfileRows, menuDishRows, sessionItemRows] =
    await Promise.all([
      db
        .select(SAFE_RESTAURANT_COLUMNS)
        .from(restaurants)
        .where(eq(restaurants.id, session.restaurantId))
        .limit(1),
      db
        .select()
        .from(profiles)
        .where(eq(profiles.userId, session.hostUserId))
        .limit(1),
      db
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
        .where(eq(dishes.restaurantId, session.restaurantId)),
      db
        .select({
          id: tableItems.id,
          dinerName: tableItems.dinerName,
          dinerDiet: tableItems.dinerDiet,
          dinerAllergens: tableItems.dinerAllergens,
          dishId: tableItems.dishId,
          quantity: tableItems.quantity,
          createdAt: tableItems.createdAt,
        })
        .from(tableItems)
        .where(eq(tableItems.sessionId, session.id))
        .orderBy(asc(tableItems.createdAt)),
    ]);

  if (restaurantRow.length === 0) {
    throw new DomainError("NOT_FOUND", "Table restaurant not found", 404);
  }

  const safeRestaurant = toSafeRestaurant(restaurantRow[0]);
  const hostProfile = hostProfileRows[0];
  const hostLat = hostProfile?.lat ?? safeRestaurant.lat;
  const hostLng = hostProfile?.lng ?? safeRestaurant.lng;
  const openStatus = isRestaurantOpenNow(safeRestaurant, options);
  const etaBase = calculateDeliveryEta(
    [],
    { lat: safeRestaurant.lat, lng: safeRestaurant.lng },
    { lat: hostLat, lng: hostLng }
  );

  const dishMap = new Map<string, GuardDish>(
    menuDishRows.map((d) => [d.id, d])
  );

  // Evaluate every item in the shared table against THAT diner's own diet & allergens
  const viewItems: TableItemView[] = [];
  const prepMinutesList: number[] = [];
  let total = 0;
  let itemCount = 0;
  let allItemsSafe = true;

  for (const row of sessionItemRows) {
    const dish = dishMap.get(row.dishId);
    if (!dish) {
      allItemsSafe = false;
      continue;
    }

    const dinerConstraints = mergeConstraints({
      diet: row.dinerDiet as Diet,
      allergens: row.dinerAllergens,
      budget: null,
      city: safeRestaurant.city,
    });
    const guard = checkDish(dish, safeRestaurant, dinerConstraints, options);
    if (!guard.allowed) {
      allItemsSafe = false;
    }

    const lineTotal = dish.price * row.quantity;
    total += lineTotal;
    itemCount += row.quantity;
    prepMinutesList.push(dish.prepMinutes);

    viewItems.push({
      id: row.id,
      diner_name: row.dinerName,
      diner_diet: row.dinerDiet as Diet,
      diner_allergens: normalizeAllergens(row.dinerAllergens),
      dish_id: dish.id,
      dish_name: dish.name,
      veg_type: dish.vegType,
      jain_friendly: dish.jainFriendly,
      spice_level: dish.spiceLevel,
      dish_allergens: [...dish.allergens],
      unit_price: dish.price,
      quantity: row.quantity,
      line_total: lineTotal,
      safety_ok: guard.allowed,
      blocked_reasons: guard.reasons.map((r) => r.message),
      warnings: [...guard.warnings],
    });
  }

  // Evaluate restaurant menu for the currently selected friend filter (or host profile default)
  const activeDiet: Diet =
    dinerFilter?.diet ?? (hostProfile?.diet as Diet | undefined) ?? "veg";
  const activeAllergens = normalizeAllergens(
    dinerFilter?.allergens ?? hostProfile?.allergens ?? []
  );
  const filterConstraints = mergeConstraints({
    diet: activeDiet,
    allergens: activeAllergens,
    budget: null,
    city: safeRestaurant.city,
  });

  const menu: MenuDishResult[] = menuDishRows.map((dish) => {
    const guard = checkDish(dish, safeRestaurant, filterConstraints, options);
    return {
      id: dish.id,
      restaurant_id: dish.restaurantId,
      name: dish.name,
      veg_type: dish.vegType,
      jain_friendly: dish.jainFriendly,
      spice_level: dish.spiceLevel,
      allergens: [...dish.allergens],
      price: dish.price,
      prep_minutes: dish.prepMinutes,
      eta_minutes: dish.prepMinutes + etaBase.travelMinutes,
      rating: dish.rating,
      allowed: guard.allowed,
      blocked_reasons: guard.reasons.map((r) => r.message),
      blocked_codes: guard.reasons.map((r) => r.code),
      warnings: [...guard.warnings],
    };
  });

  menu.sort((a, b) => {
    if (a.allowed !== b.allowed) return a.allowed ? -1 : 1;
    if (b.rating !== a.rating) return b.rating - a.rating;
    if (a.price !== b.price) return a.price - b.price;
    return a.id.localeCompare(b.id);
  });

  const eta =
    prepMinutesList.length > 0
      ? calculateDeliveryEta(
          prepMinutesList,
          { lat: safeRestaurant.lat, lng: safeRestaurant.lng },
          { lat: hostLat, lng: hostLng }
        )
      : null;

  let orderView: OrderView | null = null;
  if (session.orderId) {
    orderView = await getOrderForUser(
      session.hostUserId,
      session.orderId,
      options
    ).catch(() => null);
  }

  return {
    id: session.id,
    code: session.code,
    status: session.status as "OPEN" | "ORDERED",
    is_host: Boolean(viewerUserId && viewerUserId === session.hostUserId),
    restaurant: {
      id: safeRestaurant.id,
      name: safeRestaurant.name,
      city: safeRestaurant.city,
      cuisine: safeRestaurant.cuisine,
      rating: safeRestaurant.rating,
      open_hours: safeRestaurant.openHours,
      is_open: safeRestaurant.isOpen,
      is_open_now: openStatus.open,
      distance_km: etaBase.distanceKm,
      travel_minutes: etaBase.travelMinutes,
    },
    items: viewItems,
    total,
    item_count: itemCount,
    eta_minutes: eta ? eta.etaMinutes : null,
    all_items_safe: allItemsSafe,
    needs_extra_confirmation: total > HIGH_VALUE_THRESHOLD,
    high_value_prompted: session.highValuePromptedAt !== null,
    order: orderView,
    diner_filter: {
      diet: activeDiet,
      allergens: activeAllergens,
    },
    menu,
    created_at: session.createdAt.toISOString(),
  };
}

export async function addTableItem(
  rawCode: string,
  input: {
    dinerName: string;
    dinerDiet: Diet;
    dinerAllergens: string[];
    dishId: string;
    quantity: number;
  },
  options?: GuardOptions
): Promise<TableItemView> {
  const code = normalizeTableCode(rawCode);
  const dinerName = input.dinerName.trim();
  const dishId = input.dishId.trim();
  const quantity = input.quantity;

  if (!dinerName || dinerName.length > 40) {
    throw new DomainError(
      "VALIDATION",
      "Please enter a diner name (1–40 characters).",
      400
    );
  }
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_ITEM_QUANTITY) {
    throw new DomainError(
      "VALIDATION",
      `Quantity must be between 1 and ${MAX_ITEM_QUANTITY}.`,
      400
    );
  }

  const db = getDb();
  const [session] = await db
    .select()
    .from(tableSessions)
    .where(eq(tableSessions.code, code))
    .limit(1);

  if (!session) {
    throw new DomainError("NOT_FOUND", `Table "${code}" was not found`, 404);
  }
  if (session.status !== "OPEN") {
    throw new DomainError(
      "VALIDATION",
      "This group table has already been ordered and is locked.",
      400
    );
  }

  const [restaurantRow] = await db
    .select(SAFE_RESTAURANT_COLUMNS)
    .from(restaurants)
    .where(eq(restaurants.id, session.restaurantId))
    .limit(1);

  if (!restaurantRow) {
    throw new DomainError("NOT_FOUND", "Table restaurant not found", 404);
  }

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
  if (dishRow.restaurantId !== session.restaurantId) {
    throw new DomainError(
      "CART_CONFLICT",
      `This table is ordering from restaurant ${session.restaurantId}. All picks must come from this restaurant.`,
      409
    );
  }

  const safeRestaurant = toSafeRestaurant(restaurantRow);
  const normalizedAllergens = normalizeAllergens(input.dinerAllergens);
  const dinerConstraints = mergeConstraints({
    diet: input.dinerDiet,
    allergens: normalizedAllergens,
    budget: null,
    city: safeRestaurant.city,
  });

  // Strict per-diner safety guard enforcement in code
  const guard = checkDish(dishRow, safeRestaurant, dinerConstraints, options);
  if (!guard.allowed) {
    const primary = primaryGuardError(guard)!;
    throw new DomainError(
      primary.code,
      `Blocked for ${dinerName} (${input.dinerDiet}): ${primary.message}`,
      400,
      {
        diner_name: dinerName,
        dish_id: dishRow.id,
        reasons: guard.reasons,
      }
    );
  }

  const [inserted] = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(tableItems)
      .values({
        sessionId: session.id,
        dinerName,
        dinerDiet: input.dinerDiet,
        dinerAllergens: normalizedAllergens,
        dishId: dishRow.id,
        quantity,
      })
      .returning();

    await tx
      .update(tableSessions)
      .set({
        highValuePromptedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(tableSessions.id, session.id));

    return [row];
  });

  return {
    id: inserted.id,
    diner_name: inserted.dinerName,
    diner_diet: inserted.dinerDiet as Diet,
    diner_allergens: normalizedAllergens,
    dish_id: dishRow.id,
    dish_name: dishRow.name,
    veg_type: dishRow.vegType,
    jain_friendly: dishRow.jainFriendly,
    spice_level: dishRow.spiceLevel,
    dish_allergens: [...dishRow.allergens],
    unit_price: dishRow.price,
    quantity: inserted.quantity,
    line_total: dishRow.price * inserted.quantity,
    safety_ok: true,
    blocked_reasons: [],
    warnings: [...guard.warnings],
  };
}

export async function removeTableItem(
  rawCode: string,
  itemId: string
): Promise<void> {
  const code = normalizeTableCode(rawCode);
  if (!isValidUuid(itemId)) {
    throw new DomainError("NOT_FOUND", "Table item not found", 404);
  }

  const db = getDb();
  const [session] = await db
    .select()
    .from(tableSessions)
    .where(eq(tableSessions.code, code))
    .limit(1);

  if (!session) {
    throw new DomainError("NOT_FOUND", `Table "${code}" was not found`, 404);
  }
  if (session.status !== "OPEN") {
    throw new DomainError(
      "VALIDATION",
      "This group table has already been ordered and is locked.",
      400
    );
  }

  await db.transaction(async (tx) => {
    await tx
      .delete(tableItems)
      .where(
        and(eq(tableItems.id, itemId), eq(tableItems.sessionId, session.id))
      );

    await tx
      .update(tableSessions)
      .set({
        highValuePromptedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(tableSessions.id, session.id));
  });
}

export async function confirmTableSession(
  rawCode: string,
  hostUserId: string,
  input?: { confirmHighValue?: boolean },
  options?: GuardOptions & { simSpeed?: number }
): Promise<OrderView> {
  const code = normalizeTableCode(rawCode);
  const now = options?.now ?? new Date();
  const db = getDb();

  const txResult = await db.transaction(async (tx) => {
    // 1. Lock session row so duplicate confirms serialize cleanly
    const [session] = await tx
      .select()
      .from(tableSessions)
      .where(eq(tableSessions.code, code))
      .for("update");

    if (!session) {
      throw new DomainError("NOT_FOUND", `Table "${code}" was not found`, 404);
    }
    if (session.hostUserId !== hostUserId) {
      throw new DomainError(
        "UNAUTHORIZED",
        "Only the table host can confirm and place the group order.",
        403
      );
    }
    if (session.status !== "OPEN") {
      throw new DomainError(
        "CONFIRMATION_INVALID",
        "This group table order has already been placed.",
        400
      );
    }

    const [hostProfile] = await tx
      .select()
      .from(profiles)
      .where(eq(profiles.userId, hostUserId))
      .limit(1);

    if (!hostProfile) {
      throw new DomainError("NOT_FOUND", "Host profile not found", 404);
    }

    const [restaurantRow] = await tx
      .select(SAFE_RESTAURANT_COLUMNS)
      .from(restaurants)
      .where(eq(restaurants.id, session.restaurantId))
      .limit(1);

    if (!restaurantRow) {
      throw new DomainError("NOT_FOUND", "Table restaurant not found", 404);
    }

    const items = await tx
      .select({
        id: tableItems.id,
        dinerName: tableItems.dinerName,
        dinerDiet: tableItems.dinerDiet,
        dinerAllergens: tableItems.dinerAllergens,
        dishId: tableItems.dishId,
        quantity: tableItems.quantity,
      })
      .from(tableItems)
      .where(eq(tableItems.sessionId, session.id));

    if (items.length === 0) {
      throw new DomainError(
        "VALIDATION",
        "Add at least one dish to the table before placing the order.",
        400
      );
    }

    const dishIds = Array.from(new Set(items.map((i) => i.dishId)));
    const dishRows = await tx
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
      .where(inArray(dishes.id, dishIds));

    const dishMap = new Map<string, GuardDish>(dishRows.map((d) => [d.id, d]));
    const safeRestaurant = toSafeRestaurant(restaurantRow);

    if (
      safeRestaurant.city.trim().toLowerCase() !==
      hostProfile.city.trim().toLowerCase()
    ) {
      throw new DomainError(
        "VALIDATION",
        `Restaurant ${safeRestaurant.name} is no longer in the host's city (${hostProfile.city}).`,
        400
      );
    }

    // 2. Re-run checkDish for every table item against THAT diner's own diet & allergens
    let total = 0;
    const aggregated = new Map<
      string,
      { dish: GuardDish; quantity: number }
    >();

    for (const item of items) {
      const dish = dishMap.get(item.dishId);
      if (!dish) {
        throw new DomainError(
          "NOT_FOUND",
          `Dish ${item.dishId} for ${item.dinerName} is no longer available.`,
          404
        );
      }

      const dinerConstraints = mergeConstraints({
        diet: item.dinerDiet as Diet,
        allergens: item.dinerAllergens,
        budget: null,
        city: hostProfile.city,
      });
      const guard = checkDish(dish, safeRestaurant, dinerConstraints, options);
      if (!guard.allowed) {
        const primary = primaryGuardError(guard)!;
        throw new DomainError(
          primary.code,
          `Blocked for ${item.dinerName} (${item.dinerDiet}): ${primary.message}`,
          400,
          { diner_name: item.dinerName, dish_id: dish.id, reasons: guard.reasons }
        );
      }

      total += dish.price * item.quantity;
      const existing = aggregated.get(dish.id);
      if (existing) {
        existing.quantity += item.quantity;
      } else {
        aggregated.set(dish.id, { dish, quantity: item.quantity });
      }
    }

    // 3. Two-step confirmation for group orders strictly > ₹2,000
    if (total > HIGH_VALUE_THRESHOLD) {
      if (
        session.highValuePromptedAt === null ||
        input?.confirmHighValue !== true
      ) {
        if (session.highValuePromptedAt === null) {
          await tx
            .update(tableSessions)
            .set({ highValuePromptedAt: now, updatedAt: now })
            .where(eq(tableSessions.id, session.id));
        }
        return {
          outcome: "high_value_required" as const,
          total,
          code: session.code,
        };
      }
    }

    // 4. Create confirmation snapshot, order, and aggregated order_items atomically
    const aggList = Array.from(aggregated.values());
    const address: AddressSnapshot = {
      city: hostProfile.city,
      addressText: hostProfile.addressText,
      lat: hostProfile.lat,
      lng: hostProfile.lng,
    };
    const eta = calculateDeliveryEta(
      aggList.map((entry) => entry.dish.prepMinutes),
      { lat: safeRestaurant.lat, lng: safeRestaurant.lng },
      { lat: address.lat, lng: address.lng }
    );
    const cartHash = computeCartHash(
      safeRestaurant.id,
      aggList.map((entry) => ({
        dishId: entry.dish.id,
        quantity: entry.quantity,
        unitPrice: entry.dish.price,
      }))
    );

    const [conf] = await tx
      .insert(confirmations)
      .values({
        userId: hostUserId,
        cartVersion: 1,
        cartHash,
        total,
        address,
        expiresAt: new Date(now.getTime() + 10 * 60 * 1000),
        usedAt: now,
        highValuePromptedAt: session.highValuePromptedAt ?? (total > HIGH_VALUE_THRESHOLD ? now : null),
        createdAt: now,
      })
      .returning({ id: confirmations.id });

    const [createdOrder] = await tx
      .insert(orders)
      .values({
        userId: hostUserId,
        restaurantId: safeRestaurant.id,
        total,
        address,
        etaMinutes: eta.etaMinutes,
        placedAt: now,
        cancelledAt: null,
        confirmationId: conf.id,
      })
      .returning({ id: orders.id });

    await tx.insert(orderItems).values(
      aggList.map((entry) => ({
        orderId: createdOrder.id,
        dishId: entry.dish.id,
        name: entry.dish.name,
        unitPrice: entry.dish.price,
        quantity: entry.quantity,
      }))
    );

    await tx
      .update(tableSessions)
      .set({
        status: "ORDERED",
        orderId: createdOrder.id,
        updatedAt: now,
      })
      .where(eq(tableSessions.id, session.id));

    return {
      outcome: "placed" as const,
      orderId: createdOrder.id,
    };
  });

  if (txResult.outcome === "high_value_required") {
    throw new DomainError(
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
      `Group order total ₹${txResult.total} exceeds ₹${HIGH_VALUE_THRESHOLD}. Click confirm one more time to place it.`,
      409,
      { total: txResult.total, threshold: HIGH_VALUE_THRESHOLD, code: txResult.code }
    );
  }

  return getOrderForUser(hostUserId, txResult.orderId, {
    now,
    simSpeed: options?.simSpeed,
  });
}
