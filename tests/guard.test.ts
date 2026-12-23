import { describe, expect, it } from "vitest";
import {
  checkDish,
  checkOrderBudget,
  isWithinOpenHours,
  mergeConstraints,
  primaryGuardError,
  stricterDiet,
  type GuardDish,
  type GuardRestaurant,
} from "@/lib/domain/guard";

const baseRestaurant: GuardRestaurant = {
  id: "R001",
  name: "Test Kitchen",
  city: "Bengaluru",
  cuisine: "South Indian",
  lat: 12.968,
  lng: 77.587,
  rating: 4.5,
  openHours: "10:00-23:00",
  isOpen: true,
  priceBand: 2,
};

const closedRestaurant: GuardRestaurant = {
  ...baseRestaurant,
  id: "R013",
  isOpen: false,
};

const baseDish: GuardDish = {
  id: "D0001",
  restaurantId: "R001",
  name: "Mysore Masala Dosa",
  vegType: "veg",
  jainFriendly: false,
  spiceLevel: 4,
  allergens: [],
  price: 250,
  prepMinutes: 15,
  rating: 4.5,
};

describe("domain safety guard", () => {
  it("enforces all four diets strictly", () => {
    const jainDish: GuardDish = {
      ...baseDish,
      id: "D0002",
      vegType: "veg",
      jainFriendly: true,
    };
    const vegDish: GuardDish = {
      ...baseDish,
      id: "D0003",
      vegType: "veg",
      jainFriendly: false,
    };
    const eggDish: GuardDish = {
      ...baseDish,
      id: "D0004",
      vegType: "egg",
      jainFriendly: false,
    };
    const nonvegDish: GuardDish = {
      ...baseDish,
      id: "D0005",
      vegType: "nonveg",
      jainFriendly: false,
    };

    const jainRules = mergeConstraints({
      diet: "jain",
      allergens: [],
      city: "Bengaluru",
    });
    expect(checkDish(jainDish, baseRestaurant, jainRules).allowed).toBe(true);
    expect(checkDish(vegDish, baseRestaurant, jainRules).allowed).toBe(false);
    expect(
      checkDish(vegDish, baseRestaurant, jainRules).reasons[0].code
    ).toBe("DIET_VIOLATION");
    expect(checkDish(eggDish, baseRestaurant, jainRules).allowed).toBe(false);
    expect(checkDish(nonvegDish, baseRestaurant, jainRules).allowed).toBe(
      false
    );

    const vegRules = mergeConstraints({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
    });
    expect(checkDish(jainDish, baseRestaurant, vegRules).allowed).toBe(true);
    expect(checkDish(vegDish, baseRestaurant, vegRules).allowed).toBe(true);
    expect(checkDish(eggDish, baseRestaurant, vegRules).allowed).toBe(false);
    expect(checkDish(nonvegDish, baseRestaurant, vegRules).allowed).toBe(false);

    const eggRules = mergeConstraints({
      diet: "eggetarian",
      allergens: [],
      city: "Bengaluru",
    });
    expect(checkDish(jainDish, baseRestaurant, eggRules).allowed).toBe(true);
    expect(checkDish(vegDish, baseRestaurant, eggRules).allowed).toBe(true);
    expect(checkDish(eggDish, baseRestaurant, eggRules).allowed).toBe(true);
    expect(checkDish(nonvegDish, baseRestaurant, eggRules).allowed).toBe(false);

    const nonvegRules = mergeConstraints({
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
    });
    expect(checkDish(jainDish, baseRestaurant, nonvegRules).allowed).toBe(true);
    expect(checkDish(vegDish, baseRestaurant, nonvegRules).allowed).toBe(true);
    expect(checkDish(eggDish, baseRestaurant, nonvegRules).allowed).toBe(true);
    expect(checkDish(nonvegDish, baseRestaurant, nonvegRules).allowed).toBe(
      true
    );
  });

  it("blocks every known allergen", () => {
    const allergens = [
      "dairy",
      "gluten",
      "soy",
      "peanut",
      "tree_nut",
      "egg",
      "shellfish",
    ];

    for (const allergen of allergens) {
      const rules = mergeConstraints({
        diet: "nonveg",
        allergens: [allergen],
        city: "Bengaluru",
      });
      const unsafeDish: GuardDish = { ...baseDish, allergens: [allergen] };
      const res = checkDish(unsafeDish, baseRestaurant, rules);
      expect(res.allowed).toBe(false);
      expect(res.reasons[0]).toMatchObject({
        code: "ALLERGEN_BLOCKED",
        allergen,
      });

      const safeDish: GuardDish = { ...baseDish, allergens: [] };
      expect(checkDish(safeDish, baseRestaurant, rules).allowed).toBe(true);
    }
  });

  it("expands allergen synonyms including hyphens and underscores", () => {
    const rules = mergeConstraints(
      {
        diet: "nonveg",
        allergens: ["nuts", "milk", "tree-nut"],
        city: "Bengaluru",
      },
      {
        excludeAllergens: ["lactose", "wheat", "prawn", "crab", "shrimp"],
      }
    );
    expect(rules.allergens).toEqual([
      "dairy",
      "gluten",
      "peanut",
      "shellfish",
      "tree_nut",
    ]);

    expect(
      checkDish({ ...baseDish, allergens: ["tree_nut"] }, baseRestaurant, rules)
        .allowed
    ).toBe(false);
    expect(
      checkDish({ ...baseDish, allergens: ["peanut"] }, baseRestaurant, rules)
        .allowed
    ).toBe(false);
    expect(
      checkDish({ ...baseDish, allergens: ["dairy"] }, baseRestaurant, rules)
        .allowed
    ).toBe(false);
    expect(
      checkDish({ ...baseDish, allergens: ["gluten"] }, baseRestaurant, rules)
        .allowed
    ).toBe(false);
    expect(
      checkDish(
        { ...baseDish, allergens: ["shellfish"] },
        baseRestaurant,
        rules
      ).allowed
    ).toBe(false);
  });

  it("handles fish allergy by name check and always emits verification warning", () => {
    const rules = mergeConstraints({
      diet: "nonveg",
      allergens: ["fish"],
      city: "Bengaluru",
    });

    const fishDish: GuardDish = {
      ...baseDish,
      name: "Fish Fry (Large)",
      vegType: "nonveg",
      allergens: [],
    };
    const blocked = checkDish(fishDish, baseRestaurant, rules);
    expect(blocked.allowed).toBe(false);
    expect(blocked.reasons[0]).toMatchObject({
      code: "ALLERGEN_BLOCKED",
      allergen: "fish",
    });
    expect(blocked.warnings.some((w) => w.toLowerCase().includes("fish"))).toBe(
      true
    );

    const chickenDish: GuardDish = {
      ...baseDish,
      name: "Chicken Curry",
      vegType: "nonveg",
      allergens: [],
    };
    const allowed = checkDish(chickenDish, baseRestaurant, rules);
    expect(allowed.allowed).toBe(true);
    expect(allowed.warnings.some((w) => w.toLowerCase().includes("fish"))).toBe(
      true
    );

    // Ensure "shellfish" in a dish name does not falsely trigger the fish-name regex
    const shellfishNameDish: GuardDish = {
      ...baseDish,
      name: "Shellfish Platter",
      vegType: "nonveg",
      allergens: [],
    };
    expect(checkDish(shellfishNameDish, baseRestaurant, rules).allowed).toBe(
      true
    );
  });

  it("only tightens constraints and never allows a request to loosen profile rules", () => {
    expect(stricterDiet("jain", "nonveg")).toBe("jain");
    expect(stricterDiet("veg", "nonveg")).toBe("veg");
    expect(stricterDiet("nonveg", "veg")).toBe("veg");
    expect(stricterDiet("veg", "jain")).toBe("jain");

    const jainCannotLoosen = mergeConstraints(
      { diet: "jain", allergens: ["peanut"], city: "Mumbai" },
      { diet: "nonveg", excludeAllergens: ["dairy"] }
    );
    expect(jainCannotLoosen.diet).toBe("jain");
    expect(jainCannotLoosen.allergens).toEqual(["dairy", "peanut"]);

    const nonvegTightensWithVegOnly = mergeConstraints(
      { diet: "nonveg", allergens: ["soy"], city: "Chennai" },
      { vegOnly: true }
    );
    expect(nonvegTightensWithVegOnly.diet).toBe("veg");
    expect(nonvegTightensWithVegOnly.allergens).toEqual(["soy"]);
  });

  it("blocks closed restaurants and prioritizes allergen over diet and closed", () => {
    const rules = mergeConstraints({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
    });

    const closedRes = checkDish(baseDish, closedRestaurant, rules);
    expect(closedRes.allowed).toBe(false);
    expect(primaryGuardError(closedRes)?.code).toBe("RESTAURANT_CLOSED");

    const multiFailDish: GuardDish = {
      ...baseDish,
      restaurantId: "R013",
      vegType: "nonveg",
      allergens: ["peanut"],
    };
    const multiRes = checkDish(multiFailDish, closedRestaurant, rules);
    expect(multiRes.allowed).toBe(false);
    expect(multiRes.reasons.map((r) => r.code)).toEqual([
      "ALLERGEN_BLOCKED",
      "DIET_VIOLATION",
      "RESTAURANT_CLOSED",
    ]);
    expect(primaryGuardError(multiRes)?.code).toBe("ALLERGEN_BLOCKED");
  });

  it("enforces IST open_hours including cross-midnight windows when flag is enabled", () => {
    // 10:00-23:00 IST
    // 12:00 IST = 06:30 UTC (open)
    expect(isWithinOpenHours("10:00-23:00", new Date("2026-12-23T06:30:00Z"))).toBe(true);
    // 09:30 IST = 04:00 UTC (closed)
    expect(isWithinOpenHours("10:00-23:00", new Date("2026-12-23T04:00:00Z"))).toBe(false);
    // 23:00 IST = 17:30 UTC (end exclusive -> closed)
    expect(isWithinOpenHours("10:00-23:00", new Date("2026-12-23T17:30:00Z"))).toBe(false);

    // 18:00-02:00 IST (cross-midnight)
    // 23:30 IST = 18:00 UTC (open)
    expect(isWithinOpenHours("18:00-02:00", new Date("2026-12-23T18:00:00Z"))).toBe(true);
    // 01:30 IST = 20:00 UTC prev day (open)
    expect(isWithinOpenHours("18:00-02:00", new Date("2026-12-22T20:00:00Z"))).toBe(true);
    // 02:30 IST = 21:00 UTC prev day (closed)
    expect(isWithinOpenHours("18:00-02:00", new Date("2026-12-22T21:00:00Z"))).toBe(false);
    // 12:00 IST = 06:30 UTC (closed)
    expect(isWithinOpenHours("18:00-02:00", new Date("2026-12-23T06:30:00Z"))).toBe(false);

    const lateRestaurant: GuardRestaurant = {
      ...baseRestaurant,
      openHours: "18:00-02:00",
      isOpen: true,
    };
    const rules = mergeConstraints({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
    });

    const noonUtc = new Date("2026-12-23T06:30:00Z"); // 12:00 IST
    expect(
      checkDish(baseDish, lateRestaurant, rules, {
        enforceOpenHours: false,
        now: noonUtc,
      }).allowed
    ).toBe(true);
    const blocked = checkDish(baseDish, lateRestaurant, rules, {
      enforceOpenHours: true,
      now: noonUtc,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.reasons[0].code).toBe("RESTAURANT_CLOSED");
  });

  it("blocks dishes outside the user's city and enforces dish-restaurant integrity", () => {
    const rules = mergeConstraints({
      diet: "nonveg",
      allergens: [],
      city: "Mumbai",
    });
    const cityRes = checkDish(baseDish, baseRestaurant, rules);
    expect(cityRes.allowed).toBe(false);
    expect(cityRes.reasons[0].code).toBe("VALIDATION");

    const blrRules = mergeConstraints({
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
    });
    const wrongOwner = checkDish(
      { ...baseDish, restaurantId: "R999" },
      baseRestaurant,
      blrRules
    );
    expect(wrongOwner.allowed).toBe(false);
    expect(wrongOwner.reasons[0].code).toBe("VALIDATION");
  });

  it("treats request budget as a hard cap and profile budget as a soft warning", () => {
    const profileOnly = mergeConstraints({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 200,
    });
    const softCheck = checkOrderBudget(250, profileOnly);
    expect(softCheck.allowed).toBe(true);
    expect(softCheck.warning).toBeDefined();

    const dishWarn = checkDish(baseDish, baseRestaurant, profileOnly);
    expect(dishWarn.allowed).toBe(true);
    expect(dishWarn.warnings.length).toBeGreaterThan(0);

    const withRequestCap = mergeConstraints(
      { diet: "veg", allergens: [], city: "Bengaluru", budget: 500 },
      { maxTotal: 200 }
    );
    const hardCheck = checkOrderBudget(250, withRequestCap);
    expect(hardCheck.allowed).toBe(false);
    expect(hardCheck.code).toBe("BUDGET_EXCEEDED");
    expect(checkOrderBudget(200, withRequestCap).allowed).toBe(true);
  });
});
