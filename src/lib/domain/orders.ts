import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { getUserProfile } from "@/lib/auth/service";
import { getDb } from "@/lib/db/client";
import {
  cartItems,
  carts,
  confirmations,
  dishes,
  orderItems,
  orders,
  restaurants,
  type AddressSnapshot,
} from "@/lib/db/schema";
import { computeCartHash } from "./cart";
import { DomainError } from "./errors";
import { calculateDeliveryEta } from "./eta";
import {
  checkDish,
  mergeConstraints,
  primaryGuardError,
  type GuardDish,
  type GuardOptions,
} from "./guard";
import { HIGH_VALUE_THRESHOLD } from "./receipt";
import { SAFE_RESTAURANT_COLUMNS, toSafeRestaurant } from "./search";

export const ORDER_STATUS_THRESHOLDS = [
  { status: "PLACED", seconds: 0 },
  { status: "ACCEPTED", seconds: 20 },
  { status: "PREPARING", seconds: 45 },
  { status: "OUT_FOR_DELIVERY", seconds: 120 },
  { status: "DELIVERED", seconds: 240 },
] as const;

export type ActiveOrderStatus =
  (typeof ORDER_STATUS_THRESHOLDS)[number]["status"];
export type OrderStatus = ActiveOrderStatus | "CANCELLED";

export interface OrderLifecycle {
  status: OrderStatus;
  cancellable: boolean;
  elapsed_seconds: number;
  simulated_seconds: number;
  next_status: ActiveOrderStatus | null;
  next_transition_in_seconds: number | null;
}

export interface OrderItemView {
  dish_id: string;
  name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
}

export interface OrderView {
  id: string;
  status: OrderStatus;
  cancellable: boolean;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
  };
  items: OrderItemView[];
  total: number;
  eta_minutes: number;
  remaining_eta_minutes: number;
  address: AddressSnapshot;
  placed_at: string;
  cancelled_at: string | null;
  confirmation_id: string;
  lifecycle: OrderLifecycle;
}

export interface PlaceOrderInput {
  confirmationId: string;
  confirmHighValue?: boolean;
}

export interface OrderOptions extends GuardOptions {
  simSpeed?: number;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export function getSimSpeed(override?: number): number {
  if (typeof override === "number" && Number.isFinite(override) && override > 0) {
    return override;
  }
  const envVal = Number(process.env.SIM_SPEED);
  if (Number.isFinite(envVal) && envVal > 0) {
    return envVal;
  }
  return 1;
}

export function deriveOrderStatus(
  placedAt: Date,
  cancelledAt: Date | null,
  options?: { now?: Date; simSpeed?: number }
): OrderLifecycle {
  const now = options?.now ?? new Date();
  const simSpeed = getSimSpeed(options?.simSpeed);
  const elapsedSeconds = Math.max(
    0,
    (now.getTime() - placedAt.getTime()) / 1000
  );
  const simulatedSeconds = elapsedSeconds * simSpeed;

  if (cancelledAt !== null) {
    return {
      status: "CANCELLED",
      cancellable: false,
      elapsed_seconds: Math.floor(elapsedSeconds),
      simulated_seconds: Math.floor(simulatedSeconds),
      next_status: null,
      next_transition_in_seconds: null,
    };
  }

  let currentIdx = 0;
  for (let i = 0; i < ORDER_STATUS_THRESHOLDS.length; i++) {
    if (simulatedSeconds >= ORDER_STATUS_THRESHOLDS[i].seconds) {
      currentIdx = i;
    }
  }

  const current = ORDER_STATUS_THRESHOLDS[currentIdx];
  const next = ORDER_STATUS_THRESHOLDS[currentIdx + 1] ?? null;
  const nextTransitionInSeconds = next
    ? Math.max(0, Math.ceil((next.seconds - simulatedSeconds) / simSpeed))
    : null;

  return {
    status: current.status,
    cancellable: current.status === "PLACED" || current.status === "ACCEPTED",
    elapsed_seconds: Math.floor(elapsedSeconds),
    simulated_seconds: Math.floor(simulatedSeconds),
    next_status: next ? next.status : null,
    next_transition_in_seconds: nextTransitionInSeconds,
  };
}

function formatOrderView(params: {
  order: {
    id: string;
    restaurantId: string;
    total: number;
    address: AddressSnapshot;
    etaMinutes: number;
    placedAt: Date;
    cancelledAt: Date | null;
    confirmationId: string;
  };
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
  };
  items: readonly {
    dishId: string;
    name: string;
    unitPrice: number;
    quantity: number;
  }[];
  options?: { now?: Date; simSpeed?: number };
}): OrderView {
  const { order, restaurant, items, options } = params;
  const lifecycle = deriveOrderStatus(order.placedAt, order.cancelledAt, options);

  let remainingEtaMinutes = 0;
  if (lifecycle.status !== "DELIVERED" && lifecycle.status !== "CANCELLED") {
    const elapsedMinutes = Math.floor(lifecycle.simulated_seconds / 60);
    remainingEtaMinutes = Math.max(1, order.etaMinutes - elapsedMinutes);
  }

  return {
    id: order.id,
    status: lifecycle.status,
    cancellable: lifecycle.cancellable,
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
    },
    items: items.map((item) => ({
      dish_id: item.dishId,
      name: item.name,
      unit_price: item.unitPrice,
      quantity: item.quantity,
      line_total: item.unitPrice * item.quantity,
    })),
    total: order.total,
    eta_minutes: order.etaMinutes,
    remaining_eta_minutes: remainingEtaMinutes,
    address: order.address,
    placed_at: order.placedAt.toISOString(),
    cancelled_at: order.cancelledAt ? order.cancelledAt.toISOString() : null,
    confirmation_id: order.confirmationId,
    lifecycle,
  };
}

export async function placeOrder(
  userId: string,
  input: PlaceOrderInput,
  options?: OrderOptions
): Promise<OrderView> {
  const confirmationId = input.confirmationId?.trim() ?? "";
  if (!confirmationId || !isValidUuid(confirmationId)) {
    throw new DomainError(
      "CONFIRMATION_INVALID",
      "A valid confirmation_id from preview_order is required before placing an order.",
      400
    );
  }

  const profile = await getUserProfile(userId);
  if (!profile) {
    throw new DomainError("NOT_FOUND", "Profile not found for user", 404);
  }

  const now = options?.now ?? new Date();
  const db = getDb();

  const txResult = await db.transaction(async (tx) => {
    // 1. Lock the confirmation row so parallel place_order calls serialize cleanly.
    const [conf] = await tx
      .select()
      .from(confirmations)
      .where(eq(confirmations.id, confirmationId))
      .for("update");

    if (!conf) {
      throw new DomainError(
        "CONFIRMATION_INVALID",
        "Confirmation ID was not found. Please preview your order first.",
        400
      );
    }
    if (conf.userId !== userId) {
      throw new DomainError(
        "CONFIRMATION_INVALID",
        "Confirmation ID does not belong to this user.",
        400
      );
    }
    if (conf.usedAt !== null) {
      throw new DomainError(
        "CONFIRMATION_INVALID",
        "This confirmation ID has already been used.",
        400
      );
    }
    if (conf.expiresAt.getTime() <= now.getTime()) {
      throw new DomainError(
        "CONFIRMATION_INVALID",
        "This confirmation ID has expired. Please preview your order again.",
        400
      );
    }

    // 2. Lock the user's cart row and verify cart state matches the preview snapshot.
    const [cartRow] = await tx
      .select()
      .from(carts)
      .where(eq(carts.userId, userId))
      .for("update");

    const currentItems = await tx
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

    if (!cartRow || !cartRow.restaurantId || currentItems.length === 0) {
      throw new DomainError(
        "CONFIRMATION_INVALID",
        "Your cart is empty or changed since preview. Please preview your order again.",
        400
      );
    }

    const currentHash = computeCartHash(
      cartRow.restaurantId,
      currentItems.map((i) => ({
        dishId: i.dishId,
        quantity: i.quantity,
        unitPrice: i.price,
      }))
    );
    const currentTotal = currentItems.reduce(
      (sum, item) => sum + item.price * item.quantity,
      0
    );

    if (
      cartRow.version !== conf.cartVersion ||
      currentHash !== conf.cartHash ||
      currentTotal !== conf.total
    ) {
      throw new DomainError(
        "CONFIRMATION_INVALID",
        "Your cart changed after preview. Please preview your order again before placing it.",
        400
      );
    }

    // 3. Re-run safety guard on every item against current profile and restaurant status.
    const [restaurantRow] = await tx
      .select(SAFE_RESTAURANT_COLUMNS)
      .from(restaurants)
      .where(eq(restaurants.id, cartRow.restaurantId))
      .limit(1);

    if (!restaurantRow) {
      throw new DomainError("NOT_FOUND", "Restaurant not found", 404);
    }

    const safeRestaurant = toSafeRestaurant(restaurantRow);
    const constraints = mergeConstraints(profile);

    for (const row of currentItems) {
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
    }

    // 4. High-value (> ₹2,000) two-step confirmation gate.
    // Return cleanly so high_value_prompted_at commits instead of rolling back.
    if (conf.total > HIGH_VALUE_THRESHOLD) {
      if (conf.highValuePromptedAt === null || input.confirmHighValue !== true) {
        if (conf.highValuePromptedAt === null) {
          await tx
            .update(confirmations)
            .set({ highValuePromptedAt: now })
            .where(eq(confirmations.id, conf.id));
        }
        return {
          outcome: "high_value_required" as const,
          total: conf.total,
          confirmationId: conf.id,
        };
      }
    }

    // 5. Compute ETA, create order + order_items, mark confirmation used, clear cart.
    const eta = calculateDeliveryEta(
      currentItems.map((i) => i.prepMinutes),
      { lat: safeRestaurant.lat, lng: safeRestaurant.lng },
      { lat: conf.address.lat, lng: conf.address.lng }
    );

    const [createdOrder] = await tx
      .insert(orders)
      .values({
        userId,
        restaurantId: safeRestaurant.id,
        total: conf.total,
        address: conf.address,
        etaMinutes: eta.etaMinutes,
        placedAt: now,
        cancelledAt: null,
        confirmationId: conf.id,
      })
      .returning();

    const insertedItems = currentItems.map((item) => ({
      orderId: createdOrder.id,
      dishId: item.dishId,
      name: item.name,
      unitPrice: item.price,
      quantity: item.quantity,
    }));

    await tx.insert(orderItems).values(insertedItems);

    await tx
      .update(confirmations)
      .set({ usedAt: now })
      .where(eq(confirmations.id, conf.id));

    await tx.delete(cartItems).where(eq(cartItems.userId, userId));
    await tx
      .update(carts)
      .set({
        restaurantId: null,
        version: cartRow.version + 1,
        updatedAt: now,
      })
      .where(eq(carts.userId, userId));

    return {
      outcome: "placed" as const,
      order: createdOrder,
      restaurant: safeRestaurant,
      items: insertedItems,
    };
  });

  if (txResult.outcome === "high_value_required") {
    throw new DomainError(
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
      `Order total ₹${txResult.total} exceeds ₹${HIGH_VALUE_THRESHOLD}. Ask the user to confirm again, then call place_order with confirmation_id "${txResult.confirmationId}" and confirm_high_value: true.`,
      409,
      {
        confirmation_id: txResult.confirmationId,
        total: txResult.total,
        threshold: HIGH_VALUE_THRESHOLD,
      }
    );
  }

  return formatOrderView({
    order: txResult.order,
    restaurant: txResult.restaurant,
    items: txResult.items,
    options,
  });
}

export async function cancelOrder(
  userId: string,
  orderId: string,
  options?: { now?: Date; simSpeed?: number }
): Promise<OrderView> {
  const id = orderId.trim();
  if (!id || !isValidUuid(id)) {
    throw new DomainError("NOT_FOUND", "Order not found", 404);
  }

  const now = options?.now ?? new Date();
  const db = getDb();

  const updated = await db.transaction(async (tx) => {
    const [orderRow] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, id), eq(orders.userId, userId)))
      .for("update");

    if (!orderRow) {
      throw new DomainError("NOT_FOUND", "Order not found", 404);
    }

    const lifecycle = deriveOrderStatus(
      orderRow.placedAt,
      orderRow.cancelledAt,
      { now, simSpeed: options?.simSpeed }
    );

    if (orderRow.cancelledAt !== null) {
      throw new DomainError(
        "NOT_CANCELLABLE",
        "This order has already been cancelled.",
        400,
        { status: "CANCELLED" }
      );
    }

    if (!lifecycle.cancellable) {
      throw new DomainError(
        "NOT_CANCELLABLE",
        `Order cannot be cancelled once it is ${lifecycle.status}. Cancellation is only allowed in PLACED or ACCEPTED states.`,
        400,
        { status: lifecycle.status }
      );
    }

    const [cancelledOrder] = await tx
      .update(orders)
      .set({ cancelledAt: now })
      .where(eq(orders.id, orderRow.id))
      .returning();

    const [restaurantRow] = await tx
      .select(SAFE_RESTAURANT_COLUMNS)
      .from(restaurants)
      .where(eq(restaurants.id, cancelledOrder.restaurantId))
      .limit(1);

    const items = await tx
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, cancelledOrder.id))
      .orderBy(asc(orderItems.dishId));

    return {
      order: cancelledOrder,
      restaurant: restaurantRow
        ? toSafeRestaurant(restaurantRow)
        : {
            id: cancelledOrder.restaurantId,
            name: cancelledOrder.restaurantId,
            city: cancelledOrder.address.city,
            cuisine: "Unknown",
          },
      items,
    };
  });

  return formatOrderView({
    order: updated.order,
    restaurant: updated.restaurant,
    items: updated.items,
    options: { now, simSpeed: options?.simSpeed },
  });
}

export async function getOrderForUser(
  userId: string,
  orderId?: string,
  options?: { now?: Date; simSpeed?: number }
): Promise<OrderView> {
  const db = getDb();

  let orderRow;
  if (orderId !== undefined) {
    const id = orderId.trim();
    if (!id || !isValidUuid(id)) {
      throw new DomainError("NOT_FOUND", "Order not found", 404);
    }
    const rows = await db
      .select()
      .from(orders)
      .where(and(eq(orders.id, id), eq(orders.userId, userId)))
      .limit(1);
    orderRow = rows[0];
  } else {
    const rows = await db
      .select()
      .from(orders)
      .where(eq(orders.userId, userId))
      .orderBy(desc(orders.placedAt))
      .limit(1);
    orderRow = rows[0];
  }

  if (!orderRow) {
    throw new DomainError("NOT_FOUND", "Order not found", 404);
  }

  const [restaurantRow] = await db
    .select(SAFE_RESTAURANT_COLUMNS)
    .from(restaurants)
    .where(eq(restaurants.id, orderRow.restaurantId))
    .limit(1);

  const items = await db
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, orderRow.id))
    .orderBy(asc(orderItems.dishId));

  return formatOrderView({
    order: orderRow,
    restaurant: restaurantRow
      ? toSafeRestaurant(restaurantRow)
      : {
          id: orderRow.restaurantId,
          name: orderRow.restaurantId,
          city: orderRow.address.city,
          cuisine: "Unknown",
        },
    items,
    options,
  });
}

export async function listOrdersForUser(
  userId: string,
  options?: { now?: Date; simSpeed?: number }
): Promise<OrderView[]> {
  const db = getDb();
  const orderRows = await db
    .select()
    .from(orders)
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.placedAt));

  if (orderRows.length === 0) return [];

  const orderIds = orderRows.map((o) => o.id);
  const restaurantIds = Array.from(new Set(orderRows.map((o) => o.restaurantId)));

  const [itemRows, restaurantRows] = await Promise.all([
    db
      .select()
      .from(orderItems)
      .where(inArray(orderItems.orderId, orderIds))
      .orderBy(asc(orderItems.dishId)),
    db
      .select(SAFE_RESTAURANT_COLUMNS)
      .from(restaurants)
      .where(inArray(restaurants.id, restaurantIds)),
  ]);

  const restaurantMap = new Map(
    restaurantRows.map((r) => [r.id, toSafeRestaurant(r)])
  );
  const itemsByOrder = new Map<string, (typeof itemRows)[number][]>();
  for (const item of itemRows) {
    const list = itemsByOrder.get(item.orderId);
    if (list) {
      list.push(item);
    } else {
      itemsByOrder.set(item.orderId, [item]);
    }
  }

  return orderRows.map((orderRow) => {
    const restaurant = restaurantMap.get(orderRow.restaurantId) ?? {
      id: orderRow.restaurantId,
      name: orderRow.restaurantId,
      city: orderRow.address.city,
      cuisine: "Unknown",
    };
    return formatOrderView({
      order: orderRow,
      restaurant,
      items: itemsByOrder.get(orderRow.id) ?? [],
      options,
    });
  });
}
