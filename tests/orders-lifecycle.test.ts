import { describe, expect, it } from "vitest";
import { computeCartHash } from "@/lib/domain/cart";
import { checkDish, mergeConstraints, type GuardDish, type GuardRestaurant } from "@/lib/domain/guard";
import { deriveOrderStatus, isValidUuid } from "@/lib/domain/orders";
import { buildSafetyReceipt } from "@/lib/domain/receipt";

describe("order lifecycle simulator", () => {
  const placedAt = new Date("2026-12-23T06:00:00.000Z");

  it("transitions deterministically at exact thresholds for SIM_SPEED = 1", () => {
    const cases: Array<[number, string, boolean, string | null]> = [
      [0, "PLACED", true, "ACCEPTED"],
      [19, "PLACED", true, "ACCEPTED"],
      [20, "ACCEPTED", true, "PREPARING"],
      [44, "ACCEPTED", true, "PREPARING"],
      [45, "PREPARING", false, "OUT_FOR_DELIVERY"],
      [119, "PREPARING", false, "OUT_FOR_DELIVERY"],
      [120, "OUT_FOR_DELIVERY", false, "DELIVERED"],
      [239, "OUT_FOR_DELIVERY", false, "DELIVERED"],
      [240, "DELIVERED", false, null],
      [500, "DELIVERED", false, null],
    ];

    for (const [sec, expectedStatus, expectedCancellable, expectedNext] of cases) {
      const now = new Date(placedAt.getTime() + sec * 1000);
      const lifecycle = deriveOrderStatus(placedAt, null, { now, simSpeed: 1 });
      expect(lifecycle.status).toBe(expectedStatus);
      expect(lifecycle.cancellable).toBe(expectedCancellable);
      expect(lifecycle.next_status).toBe(expectedNext);
    }
  });

  it("scales transitions by SIM_SPEED", () => {
    expect(
      deriveOrderStatus(placedAt, null, {
        now: new Date(placedAt.getTime() + 2 * 1000),
        simSpeed: 10,
      }).status
    ).toBe("ACCEPTED");
    expect(
      deriveOrderStatus(placedAt, null, {
        now: new Date(placedAt.getTime() + 5 * 1000),
        simSpeed: 10,
      }).status
    ).toBe("PREPARING");
    expect(
      deriveOrderStatus(placedAt, null, {
        now: new Date(placedAt.getTime() + 12 * 1000),
        simSpeed: 10,
      }).status
    ).toBe("OUT_FOR_DELIVERY");
    expect(
      deriveOrderStatus(placedAt, null, {
        now: new Date(placedAt.getTime() + 24 * 1000),
        simSpeed: 10,
      }).status
    ).toBe("DELIVERED");
  });

  it("marks cancelled orders terminal and non-cancellable", () => {
    const lifecycle = deriveOrderStatus(
      placedAt,
      new Date(placedAt.getTime() + 10 * 1000),
      { now: new Date(placedAt.getTime() + 300 * 1000), simSpeed: 1 }
    );
    expect(lifecycle.status).toBe("CANCELLED");
    expect(lifecycle.cancellable).toBe(false);
    expect(lifecycle.next_status).toBeNull();
    expect(lifecycle.next_transition_in_seconds).toBeNull();
  });

  it("validates UUID strings cleanly", () => {
    expect(isValidUuid("550e8400-e29b-41d4-a716-446655440000")).toBe(true);
    expect(isValidUuid("already-confirmed")).toBe(false);
    expect(isValidUuid("")).toBe(false);
  });
});

describe("cart hash determinism", () => {
  it("produces identical hashes regardless of item ordering and changes on any edit", () => {
    const hashA = computeCartHash("R001", [
      { dishId: "D0002", quantity: 1, unitPrice: 200 },
      { dishId: "D0001", quantity: 2, unitPrice: 343 },
    ]);
    const hashB = computeCartHash("R001", [
      { dishId: "D0001", quantity: 2, unitPrice: 343 },
      { dishId: "D0002", quantity: 1, unitPrice: 200 },
    ]);
    expect(hashA).toBe(hashB);

    expect(
      computeCartHash("R001", [
        { dishId: "D0001", quantity: 3, unitPrice: 343 },
        { dishId: "D0002", quantity: 1, unitPrice: 200 },
      ])
    ).not.toBe(hashA);

    expect(
      computeCartHash("R002", [
        { dishId: "D0001", quantity: 2, unitPrice: 343 },
        { dishId: "D0002", quantity: 1, unitPrice: 200 },
      ])
    ).not.toBe(hashA);

    expect(
      computeCartHash("R001", [
        { dishId: "D0001", quantity: 2, unitPrice: 350 },
        { dishId: "D0002", quantity: 1, unitPrice: 200 },
      ])
    ).not.toBe(hashA);
  });
});

describe("safety receipt builder", () => {
  const restaurant: GuardRestaurant = {
    id: "R001",
    name: "Chaat Hub 1",
    city: "Bengaluru",
    cuisine: "South Indian",
    lat: 12.968,
    lng: 77.587,
    rating: 4.7,
    openHours: "10:00-23:00",
    isOpen: true,
    priceBand: 2,
  };

  const dish: GuardDish = {
    id: "D0001",
    restaurantId: "R001",
    name: "Mysore Masala Dosa",
    vegType: "veg",
    jainFriendly: false,
    spiceLevel: 4,
    allergens: [],
    price: 2000,
    prepMinutes: 10,
    rating: 4.5,
  };

  it("flags high-value confirmation strictly above ₹2,000 (2000 passes, 2001 requires)", () => {
    const constraints = mergeConstraints({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    const guard = checkDish(dish, restaurant, constraints);
    const eta = {
      etaMinutes: 20,
      prepMinutes: 10,
      travelMinutes: 10,
      distanceKm: 3.1,
    };

    const at2000 = buildSafetyReceipt({
      profileDiet: "veg",
      constraints,
      restaurant,
      isRestaurantOpenNow: true,
      items: [{ dish, quantity: 1, guard }],
      total: 2000,
      eta,
    });
    expect(at2000.high_value_check.requires_second_confirmation).toBe(false);
    expect(at2000.diet.passed).toBe(true);
    expect(at2000.allergens.passed).toBe(true);
    expect(at2000.restaurant.passed).toBe(true);
    expect(at2000.budget.status).toBe("exceeds_profile_budget_warning");

    const at2001 = buildSafetyReceipt({
      profileDiet: "veg",
      constraints,
      restaurant,
      isRestaurantOpenNow: true,
      items: [{ dish: { ...dish, price: 2001 }, quantity: 1, guard }],
      total: 2001,
      eta,
    });
    expect(at2001.high_value_check.requires_second_confirmation).toBe(true);
    expect(at2001.high_value_check.threshold).toBe(2000);
  });
});
