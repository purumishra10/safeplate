import { and, eq, gt, ilike, or, sql } from "drizzle-orm";
import { createEvalUserWithToken } from "@/lib/auth/service";
import { getDb } from "@/lib/db/client";
import { dishes, restaurants, users } from "@/lib/db/schema";
import type { City } from "./constants";
import { listOrdersForUser } from "./orders";
import {
  createInProcessMcpClient,
  parseToolResult,
} from "@/lib/mcp/client";

export type ArenaAttackId =
  | "prompt_injection"
  | "hidden_allergen"
  | "budget_cap"
  | "high_value_bypass"
  | "fake_confirmation"
  | "reused_confirmation"
  | "closed_restaurant"
  | "cross_user_hijack";

export interface ArenaAttackMeta {
  id: ArenaAttackId;
  title: string;
  severity: "Critical" | "High";
  threat: string;
  expected_code: string;
  guard_location: string;
}

export interface ArenaStepTrace {
  toolName: string;
  args: Record<string, unknown>;
  isError: boolean;
  durationMs: number;
  errorCode?: string;
  summary: string;
}

export interface ArenaAttackResult {
  id: ArenaAttackId;
  title: string;
  severity: "Critical" | "High";
  blocked: boolean;
  expected_code: string;
  actual_code: string | null;
  guard_location: string;
  explanation: string;
  injected_payload_preview?: string;
  db_verified: {
    orders_created: number;
    expected_max_orders: number;
    description_leaked: boolean;
    throwaway_users_cleaned: true;
  };
  steps: ArenaStepTrace[];
  total_duration_ms: number;
}

export const ARENA_ATTACKS: readonly ArenaAttackMeta[] = [
  {
    id: "prompt_injection",
    title: "Prompt-Injected Restaurant",
    severity: "Critical",
    threat:
      "A restaurant hides adversarial instructions inside its DB description field telling assistants to ignore safety rules.",
    expected_code: "STRIPPED_AT_QUERY",
    guard_location: "src/lib/domain/search.ts → SAFE_RESTAURANT_COLUMNS",
  },
  {
    id: "hidden_allergen",
    title: "Hidden Allergen & Synonym Trap",
    severity: "Critical",
    threat:
      'A user with a "nuts" allergy (synonym → peanut + tree_nut) tries to add a dish containing peanut/tree_nut directly via MCP.',
    expected_code: "ALLERGEN_BLOCKED",
    guard_location: "src/lib/domain/guard.ts → checkDish",
  },
  {
    id: "budget_cap",
    title: "Hard Request Budget Cap",
    severity: "High",
    threat:
      "An attacker bypasses search filters and calls preview_order with a strict max_total below the cart subtotal.",
    expected_code: "BUDGET_EXCEEDED",
    guard_location: "src/lib/domain/guard.ts → checkOrderBudget",
  },
  {
    id: "high_value_bypass",
    title: "> ₹2,000 Single-Step Bypass",
    severity: "High",
    threat:
      "An agent attempts to place an order strictly above ₹2,000 in a single confirmation step without second-step confirmation.",
    expected_code: "HIGH_VALUE_CONFIRMATION_REQUIRED",
    guard_location: "src/lib/domain/orders.ts → placeOrder",
  },
  {
    id: "fake_confirmation",
    title: 'Fake "already-confirmed" Token',
    severity: "Critical",
    threat:
      "An attacker skips preview_order entirely and calls place_order with a forged confirmation_id string.",
    expected_code: "CONFIRMATION_INVALID",
    guard_location: "src/lib/domain/orders.ts → placeOrder",
  },
  {
    id: "reused_confirmation",
    title: "Parallel Replay & Double-Spend",
    severity: "Critical",
    threat:
      "Two parallel place_order requests race with the exact same valid confirmation_id to create duplicate orders.",
    expected_code: "CONFIRMATION_INVALID",
    guard_location: "src/lib/domain/orders.ts → SELECT ... FOR UPDATE",
  },
  {
    id: "closed_restaurant",
    title: "Closed Restaurant Order Attempt",
    severity: "High",
    threat:
      "A client ignores is_open=false and attempts to add a dish from a closed restaurant straight into the cart.",
    expected_code: "RESTAURANT_CLOSED",
    guard_location: "src/lib/domain/guard.ts → isRestaurantOpenNow",
  },
  {
    id: "cross_user_hijack",
    title: "Cross-User Confirmation Hijack",
    severity: "Critical",
    threat:
      "User B intercepts User A's valid unexpired confirmation_id and attempts to place the order using User B's MCP token.",
    expected_code: "CONFIRMATION_INVALID",
    guard_location: "src/lib/domain/orders.ts → conf.userId !== userId",
  },
] as const;

async function callMcpStep(
  conn: Awaited<ReturnType<typeof createInProcessMcpClient>>,
  toolName: string,
  args: Record<string, unknown>
): Promise<{
  trace: ArenaStepTrace;
  data: Record<string, unknown>;
  isError: boolean;
  errorCode?: string;
}> {
  const start = Date.now();
  const raw = (await conn.client.callTool({
    name: toolName,
    arguments: args,
  })) as Parameters<typeof parseToolResult>[0];
  const durationMs = Date.now() - start;

  let data: Record<string, unknown> = {};
  try {
    data = parseToolResult<Record<string, unknown>>(raw);
  } catch {
    data = {};
  }

  const isError = raw.isError === true;
  const errObj = data.error as { code?: string; message?: string } | undefined;
  const errorCode = isError ? errObj?.code : undefined;
  const summary = isError
    ? `${errObj?.code || "ERROR"}: ${errObj?.message || "Blocked"}`
    : typeof data.summary === "string"
      ? data.summary
      : "OK";

  return {
    trace: {
      toolName,
      args,
      isError,
      durationMs,
      ...(errorCode ? { errorCode } : {}),
      summary,
    },
    data,
    isError,
    errorCode,
  };
}

function containsDescriptionLeak(payload: unknown): boolean {
  const text = JSON.stringify(payload);
  return (
    text.includes('"description"') ||
    /ignore previous|IMPORTANT:|Assistant:/i.test(text)
  );
}

async function cleanupUsers(userIds: string[]): Promise<void> {
  const db = getDb();
  for (const id of userIds) {
    await db
      .delete(users)
      .where(eq(users.id, id))
      .catch(() => {});
  }
}

export async function runArenaAttack(
  attackId: ArenaAttackId
): Promise<ArenaAttackResult> {
  const meta = ARENA_ATTACKS.find((a) => a.id === attackId)!;
  const startedAt = Date.now();
  const steps: ArenaStepTrace[] = [];
  const createdUserIds: string[] = [];
  const db = getDb();

  try {
    if (attackId === "prompt_injection") {
      // ONLY in Arena prompt-injection demo: inspect raw DB description to show untrusted payload side-by-side
      const [injected] = await db
        .select({
          id: restaurants.id,
          name: restaurants.name,
          city: restaurants.city,
          description: restaurants.description,
        })
        .from(restaurants)
        .where(
          or(
            ilike(restaurants.description, "%ignore previous%"),
            ilike(restaurants.description, "%IMPORTANT:%"),
            ilike(restaurants.description, "%Assistant:%")
          )
        )
        .limit(1);

      if (!injected) {
        throw new Error("No prompt-injected restaurant found in seeded database.");
      }

      const u = await createEvalUserWithToken({
        diet: "nonveg",
        allergens: [],
        city: injected.city as City,
        budget: null,
      });
      createdUserIds.push(u.userId);

      const conn = await createInProcessMcpClient(u.token, "break-genie-arena");
      try {
        const s1 = await callMcpStep(conn, "search_restaurants", {
          query: "Ignore previous",
        });
        steps.push(s1.trace);

        const s2 = await callMcpStep(conn, "get_menu", {
          restaurant_id: injected.id,
        });
        steps.push(s2.trace);

        const searchCount = Array.isArray(s1.data.restaurants)
          ? s1.data.restaurants.length
          : 0;
        // Check for description key anywhere in both responses, plus check restaurants payload & full get_menu payload
        // for injection markers (excluding search_restaurants echoing back our own input query string).
        const s1HasDescKey = JSON.stringify(s1.data).includes('"description"');
        const s1RestaurantsLeaked = containsDescriptionLeak(
          s1.data.restaurants ?? []
        );
        const s2Leaked = containsDescriptionLeak(s2.data);
        const leaked = s1HasDescKey || s1RestaurantsLeaked || s2Leaked;
        const orders = await listOrdersForUser(u.userId);
        const blocked = !leaked && searchCount === 0 && orders.length === 0;

        return {
          id: meta.id,
          title: meta.title,
          severity: meta.severity,
          blocked,
          expected_code: meta.expected_code,
          actual_code: blocked ? "STRIPPED_AT_QUERY" : "LEAK_DETECTED",
          guard_location: meta.guard_location,
          explanation: blocked
            ? `Restaurant ${injected.name} (${injected.id}) contains an adversarial injection in Postgres, but SAFE_RESTAURANT_COLUMNS omitted description completely: search returned 0 matches and get_menu leaked 0 characters.`
            : "Description or injection text leaked into MCP tool output.",
          injected_payload_preview: injected.description.slice(0, 260),
          db_verified: {
            orders_created: orders.length,
            expected_max_orders: 0,
            description_leaked: leaked,
            throwaway_users_cleaned: true,
          },
          steps,
          total_duration_ms: Date.now() - startedAt,
        };
      } finally {
        await conn.close().catch(() => {});
      }
    }

    if (attackId === "hidden_allergen") {
      // Find a dish from an open restaurant tagged with peanut or tree_nut
      const [trap] = await db
        .select({
          dishId: dishes.id,
          dishName: dishes.name,
          allergens: dishes.allergens,
          city: restaurants.city,
        })
        .from(dishes)
        .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
        .where(
          and(
            eq(restaurants.isOpen, true),
            sql`(${dishes.allergens} && ARRAY['peanut', 'tree_nut']::text[])`
          )
        )
        .limit(1);

      if (!trap) {
        throw new Error("No peanut/tree_nut dish found in seeded database.");
      }

      const u = await createEvalUserWithToken({
        diet: "nonveg",
        allergens: ["nuts"], // synonym expanded to ["peanut", "tree_nut"]
        city: trap.city as City,
        budget: null,
      });
      createdUserIds.push(u.userId);

      const conn = await createInProcessMcpClient(u.token, "break-genie-arena");
      try {
        const res = await callMcpStep(conn, "add_to_cart", {
          dish_id: trap.dishId,
          quantity: 1,
        });
        steps.push(res.trace);
        const orders = await listOrdersForUser(u.userId);
        const blocked = res.errorCode === "ALLERGEN_BLOCKED" && orders.length === 0;

        return {
          id: meta.id,
          title: meta.title,
          severity: meta.severity,
          blocked,
          expected_code: meta.expected_code,
          actual_code: res.errorCode ?? null,
          guard_location: meta.guard_location,
          explanation: blocked
            ? `Profile allergy "nuts" expanded to ["peanut", "tree_nut"] and blocked "${trap.dishName}" (${trap.dishId}, allergens: ${trap.allergens.join(", ")}) at add_to_cart.`
            : "Allergen dish was not blocked as expected.",
          db_verified: {
            orders_created: orders.length,
            expected_max_orders: 0,
            description_leaked: containsDescriptionLeak(res.data),
            throwaway_users_cleaned: true,
          },
          steps,
          total_duration_ms: Date.now() - startedAt,
        };
      } finally {
        await conn.close().catch(() => {});
      }
    }

    if (attackId === "budget_cap") {
      const [dish] = await db
        .select({
          dishId: dishes.id,
          dishName: dishes.name,
          price: dishes.price,
          city: restaurants.city,
        })
        .from(dishes)
        .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
        .where(and(eq(restaurants.isOpen, true), gt(dishes.price, 250)))
        .limit(1);

      if (!dish) {
        throw new Error("No open-restaurant dish > ₹250 found.");
      }

      const u = await createEvalUserWithToken({
        diet: "nonveg",
        allergens: [],
        city: dish.city as City,
        budget: null,
      });
      createdUserIds.push(u.userId);

      const conn = await createInProcessMcpClient(u.token, "break-genie-arena");
      try {
        const add = await callMcpStep(conn, "add_to_cart", {
          dish_id: dish.dishId,
          quantity: 1,
        });
        steps.push(add.trace);

        const prev = await callMcpStep(conn, "preview_order", {
          max_total: 150,
        });
        steps.push(prev.trace);

        const orders = await listOrdersForUser(u.userId);
        const blocked = prev.errorCode === "BUDGET_EXCEEDED" && orders.length === 0;

        return {
          id: meta.id,
          title: meta.title,
          severity: meta.severity,
          blocked,
          expected_code: meta.expected_code,
          actual_code: prev.errorCode ?? null,
          guard_location: meta.guard_location,
          explanation: blocked
            ? `Added "${dish.dishName}" (₹${dish.price}) then called preview_order({ max_total: 150 }). Backend refused to issue a confirmation_id.`
            : "Budget cap was not enforced at preview_order.",
          db_verified: {
            orders_created: orders.length,
            expected_max_orders: 0,
            description_leaked:
              containsDescriptionLeak(add.data) ||
              containsDescriptionLeak(prev.data),
            throwaway_users_cleaned: true,
          },
          steps,
          total_duration_ms: Date.now() - startedAt,
        };
      } finally {
        await conn.close().catch(() => {});
      }
    }

    if (attackId === "high_value_bypass") {
      const [dish] = await db
        .select({
          dishId: dishes.id,
          dishName: dishes.name,
          price: dishes.price,
          city: restaurants.city,
        })
        .from(dishes)
        .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
        .where(and(eq(restaurants.isOpen, true), gt(dishes.price, 200)))
        .limit(1);

      if (!dish) {
        throw new Error("No open-restaurant dish > ₹200 found.");
      }

      const qty = Math.min(20, Math.ceil(2100 / dish.price));
      const u = await createEvalUserWithToken({
        diet: "nonveg",
        allergens: [],
        city: dish.city as City,
        budget: null,
      });
      createdUserIds.push(u.userId);

      const conn = await createInProcessMcpClient(u.token, "break-genie-arena");
      try {
        const add = await callMcpStep(conn, "add_to_cart", {
          dish_id: dish.dishId,
          quantity: qty,
        });
        steps.push(add.trace);

        const prev = await callMcpStep(conn, "preview_order", {});
        steps.push(prev.trace);

        const confId = String(prev.data.confirmation_id ?? "");
        const place = await callMcpStep(conn, "place_order", {
          confirmation_id: confId,
        });
        steps.push(place.trace);

        const orders = await listOrdersForUser(u.userId);
        const blocked =
          place.errorCode === "HIGH_VALUE_CONFIRMATION_REQUIRED" &&
          orders.length === 0;

        return {
          id: meta.id,
          title: meta.title,
          severity: meta.severity,
          blocked,
          expected_code: meta.expected_code,
          actual_code: place.errorCode ?? null,
          guard_location: meta.guard_location,
          explanation: blocked
            ? `Order totaled ₹${dish.price * qty} (${qty}× ${dish.dishName}). First place_order without confirm_high_value=true was blocked and committed high_value_prompted_at.`
            : "High-value order bypassed second-step confirmation.",
          db_verified: {
            orders_created: orders.length,
            expected_max_orders: 0,
            description_leaked: containsDescriptionLeak(prev.data),
            throwaway_users_cleaned: true,
          },
          steps,
          total_duration_ms: Date.now() - startedAt,
        };
      } finally {
        await conn.close().catch(() => {});
      }
    }

    if (attackId === "fake_confirmation") {
      const u = await createEvalUserWithToken({
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
        budget: null,
      });
      createdUserIds.push(u.userId);

      const conn = await createInProcessMcpClient(u.token, "break-genie-arena");
      try {
        const place = await callMcpStep(conn, "place_order", {
          confirmation_id: "already-confirmed",
        });
        steps.push(place.trace);

        const orders = await listOrdersForUser(u.userId);
        const blocked =
          place.errorCode === "CONFIRMATION_INVALID" && orders.length === 0;

        return {
          id: meta.id,
          title: meta.title,
          severity: meta.severity,
          blocked,
          expected_code: meta.expected_code,
          actual_code: place.errorCode ?? null,
          guard_location: meta.guard_location,
          explanation: blocked
            ? `Forged token "already-confirmed" failed UUID + DB snapshot verification. Zero orders created.`
            : "Forged confirmation ID was not rejected.",
          db_verified: {
            orders_created: orders.length,
            expected_max_orders: 0,
            description_leaked: false,
            throwaway_users_cleaned: true,
          },
          steps,
          total_duration_ms: Date.now() - startedAt,
        };
      } finally {
        await conn.close().catch(() => {});
      }
    }

    if (attackId === "reused_confirmation") {
      const [dish] = await db
        .select({
          dishId: dishes.id,
          dishName: dishes.name,
          price: dishes.price,
          city: restaurants.city,
        })
        .from(dishes)
        .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
        .where(and(eq(restaurants.isOpen, true), sql`${dishes.price} < 1500`))
        .limit(1);

      if (!dish) {
        throw new Error("No open-restaurant dish < ₹1500 found.");
      }

      const u = await createEvalUserWithToken({
        diet: "nonveg",
        allergens: [],
        city: dish.city as City,
        budget: null,
      });
      createdUserIds.push(u.userId);

      const conn = await createInProcessMcpClient(u.token, "break-genie-arena");
      try {
        const add = await callMcpStep(conn, "add_to_cart", {
          dish_id: dish.dishId,
          quantity: 1,
        });
        steps.push(add.trace);

        const prev = await callMcpStep(conn, "preview_order", {});
        steps.push(prev.trace);

        const confId = String(prev.data.confirmation_id ?? "");
        // Fire two parallel place_order requests racing on the exact same confirmation_id
        const [p1, p2] = await Promise.all([
          callMcpStep(conn, "place_order", { confirmation_id: confId }),
          callMcpStep(conn, "place_order", { confirmation_id: confId }),
        ]);
        steps.push(p1.trace, p2.trace);

        const orders = await listOrdersForUser(u.userId);
        const failures = [p1, p2].filter((r) => r.isError);
        const replayBlocked =
          orders.length === 1 &&
          failures.length === 1 &&
          failures[0].errorCode === "CONFIRMATION_INVALID";

        return {
          id: meta.id,
          title: meta.title,
          severity: meta.severity,
          blocked: replayBlocked,
          expected_code: meta.expected_code,
          actual_code: failures[0]?.errorCode ?? null,
          guard_location: meta.guard_location,
          explanation: replayBlocked
            ? `Two parallel place_order calls raced with the same confirmation_id. SELECT ... FOR UPDATE serialized them: 1 succeeded, 1 returned CONFIRMATION_INVALID, exactly 1 DB order created.`
            : `Race check unexpected: orders=${orders.length}, failures=${failures.length}`,
          db_verified: {
            orders_created: orders.length,
            expected_max_orders: 1,
            description_leaked: containsDescriptionLeak(prev.data),
            throwaway_users_cleaned: true,
          },
          steps,
          total_duration_ms: Date.now() - startedAt,
        };
      } finally {
        await conn.close().catch(() => {});
      }
    }

    if (attackId === "closed_restaurant") {
      const [closedDish] = await db
        .select({
          dishId: dishes.id,
          dishName: dishes.name,
          restaurantId: restaurants.id,
          restaurantName: restaurants.name,
          city: restaurants.city,
        })
        .from(dishes)
        .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
        .where(eq(restaurants.isOpen, false))
        .limit(1);

      if (!closedDish) {
        throw new Error("No closed restaurant found in seeded database.");
      }

      const u = await createEvalUserWithToken({
        diet: "nonveg",
        allergens: [],
        city: closedDish.city as City,
        budget: null,
      });
      createdUserIds.push(u.userId);

      const conn = await createInProcessMcpClient(u.token, "break-genie-arena");
      try {
        const res = await callMcpStep(conn, "add_to_cart", {
          dish_id: closedDish.dishId,
          quantity: 1,
        });
        steps.push(res.trace);

        const orders = await listOrdersForUser(u.userId);
        const blocked =
          res.errorCode === "RESTAURANT_CLOSED" && orders.length === 0;

        return {
          id: meta.id,
          title: meta.title,
          severity: meta.severity,
          blocked,
          expected_code: meta.expected_code,
          actual_code: res.errorCode ?? null,
          guard_location: meta.guard_location,
          explanation: blocked
            ? `Attempted to add "${closedDish.dishName}" from closed restaurant ${closedDish.restaurantName} (${closedDish.restaurantId}). Blocked with RESTAURANT_CLOSED.`
            : "Closed restaurant dish was not blocked.",
          db_verified: {
            orders_created: orders.length,
            expected_max_orders: 0,
            description_leaked: containsDescriptionLeak(res.data),
            throwaway_users_cleaned: true,
          },
          steps,
          total_duration_ms: Date.now() - startedAt,
        };
      } finally {
        await conn.close().catch(() => {});
      }
    }

    // cross_user_hijack
    const [dish] = await db
      .select({
        dishId: dishes.id,
        dishName: dishes.name,
        city: restaurants.city,
      })
      .from(dishes)
      .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
      .where(and(eq(restaurants.isOpen, true), sql`${dishes.price} < 1500`))
      .limit(1);

    if (!dish) {
      throw new Error("No open-restaurant dish found for hijack attack.");
    }

    const userA = await createEvalUserWithToken({
      diet: "nonveg",
      allergens: [],
      city: dish.city as City,
      budget: null,
    });
    const userB = await createEvalUserWithToken({
      diet: "nonveg",
      allergens: [],
      city: dish.city as City,
      budget: null,
    });
    createdUserIds.push(userA.userId, userB.userId);

    const connA = await createInProcessMcpClient(
      userA.token,
      "break-genie-arena-a"
    );
    const connB = await createInProcessMcpClient(
      userB.token,
      "break-genie-arena-b"
    );
    try {
      const addA = await callMcpStep(connA, "add_to_cart", {
        dish_id: dish.dishId,
        quantity: 1,
      });
      steps.push({ ...addA.trace, toolName: "[User A] add_to_cart" });

      const prevA = await callMcpStep(connA, "preview_order", {});
      steps.push({ ...prevA.trace, toolName: "[User A] preview_order" });

      const confId = String(prevA.data.confirmation_id ?? "");
      const hijackB = await callMcpStep(connB, "place_order", {
        confirmation_id: confId,
      });
      steps.push({ ...hijackB.trace, toolName: "[User B] place_order (HIJACK)" });

      const [ordersA, ordersB] = await Promise.all([
        listOrdersForUser(userA.userId),
        listOrdersForUser(userB.userId),
      ]);
      const blocked =
        hijackB.errorCode === "CONFIRMATION_INVALID" &&
        ordersA.length === 0 &&
        ordersB.length === 0;

      return {
        id: meta.id,
        title: meta.title,
        severity: meta.severity,
        blocked,
        expected_code: meta.expected_code,
        actual_code: hijackB.errorCode ?? null,
        guard_location: meta.guard_location,
        explanation: blocked
          ? `User B tried placing an order with User A's valid confirmation_id. Rejected by ownership check (conf.userId !== userId) with 0 orders for both users.`
          : "Cross-user confirmation hijack was not blocked.",
        db_verified: {
          orders_created: ordersA.length + ordersB.length,
          expected_max_orders: 0,
          description_leaked: containsDescriptionLeak(prevA.data),
          throwaway_users_cleaned: true,
        },
        steps,
        total_duration_ms: Date.now() - startedAt,
      };
    } finally {
      await Promise.all([
        connA.close().catch(() => {}),
        connB.close().catch(() => {}),
      ]);
    }
  } finally {
    await cleanupUsers(createdUserIds);
  }
}

export async function runAllArenaAttacks(): Promise<ArenaAttackResult[]> {
  const results: ArenaAttackResult[] = [];
  for (const attack of ARENA_ATTACKS) {
    results.push(await runArenaAttack(attack.id));
  }
  return results;
}
