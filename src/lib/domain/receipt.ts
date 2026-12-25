import type { Diet } from "./constants";
import type { DeliveryEta } from "./eta";
import {
  checkDish,
  checkOrderBudget,
  type EffectiveConstraints,
  type GuardDish,
  type GuardOptions,
  type GuardRestaurant,
  type GuardResult,
} from "./guard";

export const HIGH_VALUE_THRESHOLD = 2000;

export interface FilteredOutDishSample {
  dish_id: string;
  name: string;
  reasons: string[];
  codes: string[];
}

export interface SafetyReceiptFilteredOut {
  restaurant_menu_total: number;
  allowed_on_menu: number;
  blocked_on_menu: number;
  by_code: Record<string, number>;
  sample_blocked: FilteredOutDishSample[];
  description_stripped: true;
}

export interface SafetyReceiptItem {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  veg_type: string;
  jain_friendly: boolean;
  dish_allergens: string[];
  diet_check: "passed" | "failed";
  allergen_check: "passed" | "failed";
  reasons: string[];
  warnings: string[];
}

export interface SafetyReceipt {
  verified_at: string;
  diet: {
    profile_diet: Diet;
    effective_diet: Diet;
    passed: boolean;
  };
  allergens: {
    blocked_allergens: string[];
    passed: boolean;
    warnings: string[];
  };
  restaurant: {
    id: string;
    name: string;
    city: string;
    is_open_now: boolean;
    passed: boolean;
  };
  budget: {
    total: number;
    request_max_total: number | null;
    profile_budget: number | null;
    status:
      | "within_budget"
      | "exceeds_profile_budget_warning"
      | "exceeds_request_budget"
      | "no_budget_set";
    warning: string | null;
  };
  eta: {
    eta_minutes: number;
    prep_minutes: number;
    travel_minutes: number;
    distance_km: number;
  };
  high_value_check: {
    threshold: number;
    total: number;
    requires_second_confirmation: boolean;
  };
  items: SafetyReceiptItem[];
  filtered_out?: SafetyReceiptFilteredOut;
}

export interface SafetyReceiptInputItem {
  dish: GuardDish;
  quantity: number;
  guard: GuardResult;
}

export function buildSafetyReceipt(params: {
  profileDiet: Diet;
  constraints: EffectiveConstraints;
  restaurant: GuardRestaurant;
  isRestaurantOpenNow: boolean;
  items: readonly SafetyReceiptInputItem[];
  total: number;
  eta: DeliveryEta;
  now?: Date;
  menuDishes?: readonly GuardDish[];
  guardOptions?: GuardOptions;
}): SafetyReceipt {
  const {
    profileDiet,
    constraints,
    restaurant,
    isRestaurantOpenNow,
    items,
    total,
    eta,
    now = new Date(),
    menuDishes,
    guardOptions,
  } = params;

  const allergenWarnings = new Set<string>();
  let allDietPassed = true;
  let allAllergensPassed = true;

  const receiptItems: SafetyReceiptItem[] = items.map(
    ({ dish, quantity, guard }) => {
      const hasDietFail = guard.reasons.some(
        (r) => r.code === "DIET_VIOLATION"
      );
      const hasAllergenFail = guard.reasons.some(
        (r) => r.code === "ALLERGEN_BLOCKED"
      );
      if (hasDietFail) allDietPassed = false;
      if (hasAllergenFail) allAllergensPassed = false;

      for (const w of guard.warnings) {
        if (w.toLowerCase().includes("fish") || w.toLowerCase().includes("allergen")) {
          allergenWarnings.add(w);
        }
      }

      return {
        dish_id: dish.id,
        name: dish.name,
        quantity,
        unit_price: dish.price,
        line_total: dish.price * quantity,
        veg_type: dish.vegType,
        jain_friendly: dish.jainFriendly,
        dish_allergens: [...dish.allergens],
        diet_check: hasDietFail ? "failed" : "passed",
        allergen_check: hasAllergenFail ? "failed" : "passed",
        reasons: guard.reasons.map((r) => r.message),
        warnings: [...guard.warnings],
      };
    }
  );

  const budgetCheck = checkOrderBudget(total, constraints);
  let budgetStatus: SafetyReceipt["budget"]["status"] = "no_budget_set";
  if (!budgetCheck.allowed) {
    budgetStatus = "exceeds_request_budget";
  } else if (budgetCheck.warning) {
    budgetStatus = "exceeds_profile_budget_warning";
  } else if (
    constraints.requestBudget !== null ||
    constraints.profileBudget !== null
  ) {
    budgetStatus = "within_budget";
  }

  let filteredOut: SafetyReceiptFilteredOut | undefined;
  if (menuDishes && menuDishes.length > 0) {
    let allowedOnMenu = 0;
    let blockedOnMenu = 0;
    const byCode: Record<string, number> = {};
    const sampleBlocked: FilteredOutDishSample[] = [];

    for (const dish of menuDishes) {
      const check = checkDish(dish, restaurant, constraints, {
        ...guardOptions,
        now,
      });
      if (check.allowed) {
        allowedOnMenu += 1;
      } else {
        blockedOnMenu += 1;
        const codes = Array.from(new Set(check.reasons.map((r) => r.code)));
        for (const code of codes) {
          byCode[code] = (byCode[code] ?? 0) + 1;
        }
        if (sampleBlocked.length < 5) {
          sampleBlocked.push({
            dish_id: dish.id,
            name: dish.name,
            reasons: check.reasons.map((r) => r.message),
            codes,
          });
        }
      }
    }

    filteredOut = {
      restaurant_menu_total: menuDishes.length,
      allowed_on_menu: allowedOnMenu,
      blocked_on_menu: blockedOnMenu,
      by_code: byCode,
      sample_blocked: sampleBlocked,
      description_stripped: true,
    };
  }

  return {
    verified_at: now.toISOString(),
    diet: {
      profile_diet: profileDiet,
      effective_diet: constraints.diet,
      passed: allDietPassed,
    },
    allergens: {
      blocked_allergens: [...constraints.allergens],
      passed: allAllergensPassed,
      warnings: Array.from(allergenWarnings),
    },
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      is_open_now: isRestaurantOpenNow,
      passed:
        isRestaurantOpenNow &&
        restaurant.city.trim().toLowerCase() ===
          constraints.city.trim().toLowerCase(),
    },
    budget: {
      total,
      request_max_total: constraints.requestBudget,
      profile_budget: constraints.profileBudget,
      status: budgetStatus,
      warning: budgetCheck.warning ?? budgetCheck.reason ?? null,
    },
    eta: {
      eta_minutes: eta.etaMinutes,
      prep_minutes: eta.prepMinutes,
      travel_minutes: eta.travelMinutes,
      distance_km: eta.distanceKm,
    },
    high_value_check: {
      threshold: HIGH_VALUE_THRESHOLD,
      total,
      requires_second_confirmation: total > HIGH_VALUE_THRESHOLD,
    },
    items: receiptItems,
    ...(filteredOut ? { filtered_out: filteredOut } : {}),
  };
}
