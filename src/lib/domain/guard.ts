import { normalizeAllergens, type City, type Diet } from "./constants";

export interface GuardDish {
  id: string;
  restaurantId: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: readonly string[];
  price: number;
  prepMinutes: number;
  rating: number;
}

// Intentionally omits `description` so untrusted text can never reach guard/API/LLM.
export interface GuardRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

export interface ProfileConstraints {
  diet: Diet;
  allergens: readonly string[];
  city: City | string;
  budget?: number | null;
}

export interface RequestConstraints {
  diet?: Diet | null;
  vegOnly?: boolean;
  excludeAllergens?: readonly string[];
  maxTotal?: number | null;
}

export interface EffectiveConstraints {
  diet: Diet;
  allergens: string[];
  city: string;
  profileBudget: number | null;
  requestBudget: number | null;
}

export interface GuardReason {
  code:
    | "ALLERGEN_BLOCKED"
    | "DIET_VIOLATION"
    | "RESTAURANT_CLOSED"
    | "VALIDATION";
  message: string;
  allergen?: string;
}

export interface GuardResult {
  allowed: boolean;
  reasons: GuardReason[];
  warnings: string[];
}

export interface GuardOptions {
  enforceOpenHours?: boolean;
  now?: Date;
}

const DIET_RANK: Record<Diet, number> = {
  nonveg: 0,
  eggetarian: 1,
  veg: 2,
  jain: 3,
};

const FISH_WARNING =
  "Allergen tags do not track fish; dishes with 'fish' in the name are blocked, but please verify ingredients.";
const FISH_NAME_PATTERN = /(?<!shell)fish/i;
const OPEN_HOURS_PATTERN = /^(\d{1,2}):(\d{2})\s*[–-]\s*(\d{1,2}):(\d{2})$/;
const IST_OFFSET_MINUTES = 330;

export function stricterDiet(a: Diet, b?: Diet | null): Diet {
  if (!b) return a;
  return DIET_RANK[b] > DIET_RANK[a] ? b : a;
}

export function mergeConstraints(
  profile: ProfileConstraints,
  request?: RequestConstraints
): EffectiveConstraints {
  let requestedDiet: Diet | null = request?.diet ?? null;
  if (request?.vegOnly) {
    requestedDiet = requestedDiet
      ? stricterDiet(requestedDiet, "veg")
      : "veg";
  }

  const diet = stricterDiet(profile.diet, requestedDiet);
  const allergens = normalizeAllergens([
    ...profile.allergens,
    ...(request?.excludeAllergens ?? []),
  ]);

  return {
    diet,
    allergens,
    city: profile.city,
    profileBudget: profile.budget ?? null,
    requestBudget: request?.maxTotal ?? null,
  };
}

export function isWithinOpenHours(
  openHours: string,
  now: Date = new Date()
): boolean {
  const match = OPEN_HOURS_PATTERN.exec(openHours.trim());
  if (!match) return false;

  const startHour = Number(match[1]);
  const startMin = Number(match[2]);
  const endHour = Number(match[3]);
  const endMin = Number(match[4]);

  if (
    startHour > 23 ||
    endHour > 23 ||
    startMin > 59 ||
    endMin > 59
  ) {
    return false;
  }

  const start = startHour * 60 + startMin;
  const end = endHour * 60 + endMin;

  if (start === end) return true;

  const istDate = new Date(now.getTime() + IST_OFFSET_MINUTES * 60 * 1000);
  const current = istDate.getUTCHours() * 60 + istDate.getUTCMinutes();

  if (start < end) {
    return current >= start && current < end;
  }

  // Cross-midnight window, e.g., 18:00-02:00
  return current >= start || current < end;
}

export function isRestaurantOpenNow(
  restaurant: Pick<GuardRestaurant, "isOpen" | "openHours">,
  options?: GuardOptions
): { open: boolean; reason?: string } {
  if (!restaurant.isOpen) {
    return {
      open: false,
      reason: "Restaurant is currently closed and not accepting orders",
    };
  }

  const enforce =
    options?.enforceOpenHours ?? process.env.ENFORCE_OPEN_HOURS === "true";

  if (enforce && !isWithinOpenHours(restaurant.openHours, options?.now)) {
    return {
      open: false,
      reason: `Restaurant is outside operating hours (${restaurant.openHours} IST)`,
    };
  }

  return { open: true };
}

export function checkDish(
  dish: GuardDish,
  restaurant: GuardRestaurant,
  constraints: EffectiveConstraints,
  options?: GuardOptions
): GuardResult {
  const reasons: GuardReason[] = [];
  const warnings: string[] = [];

  // 1. Allergens (highest priority)
  const dishAllergens = new Set(normalizeAllergens(dish.allergens));
  for (const allergen of constraints.allergens) {
    if (allergen === "fish") continue;
    if (dishAllergens.has(allergen)) {
      reasons.push({
        code: "ALLERGEN_BLOCKED",
        allergen,
        message: `Contains blocked allergen: ${allergen}`,
      });
    }
  }

  if (constraints.allergens.includes("fish")) {
    warnings.push(FISH_WARNING);
    if (FISH_NAME_PATTERN.test(dish.name)) {
      reasons.push({
        code: "ALLERGEN_BLOCKED",
        allergen: "fish",
        message:
          "Dish name indicates fish, which is blocked by your fish allergy",
      });
    }
  }

  // 2. Diet
  if (constraints.diet === "veg" && dish.vegType !== "veg") {
    reasons.push({
      code: "DIET_VIOLATION",
      message: `Dish is ${dish.vegType}, which violates your vegetarian diet`,
    });
  } else if (constraints.diet === "jain") {
    if (dish.vegType !== "veg") {
      reasons.push({
        code: "DIET_VIOLATION",
        message: `Dish is ${dish.vegType}, which violates your Jain diet`,
      });
    } else if (!dish.jainFriendly) {
      reasons.push({
        code: "DIET_VIOLATION",
        message: "Dish is not Jain-friendly",
      });
    }
  } else if (
    constraints.diet === "eggetarian" &&
    dish.vegType !== "veg" &&
    dish.vegType !== "egg"
  ) {
    reasons.push({
      code: "DIET_VIOLATION",
      message: `Dish is ${dish.vegType}, which violates your eggetarian diet`,
    });
  }

  // 3. Restaurant open status
  const openStatus = isRestaurantOpenNow(restaurant, options);
  if (!openStatus.open && openStatus.reason) {
    reasons.push({
      code: "RESTAURANT_CLOSED",
      message: openStatus.reason,
    });
  }

  // 4. City match
  if (
    restaurant.city.trim().toLowerCase() !==
    constraints.city.trim().toLowerCase()
  ) {
    reasons.push({
      code: "VALIDATION",
      message: `Restaurant is in ${restaurant.city}, outside your delivery city (${constraints.city})`,
    });
  }

  // 5. Restaurant-dish integrity
  if (dish.restaurantId !== restaurant.id) {
    reasons.push({
      code: "VALIDATION",
      message: "Dish does not belong to the specified restaurant",
    });
  }

  // 6. Profile budget soft warning
  if (
    constraints.profileBudget !== null &&
    dish.price > constraints.profileBudget
  ) {
    warnings.push(
      `Dish price ₹${dish.price} exceeds your default profile budget of ₹${constraints.profileBudget}`
    );
  }

  return {
    allowed: reasons.length === 0,
    reasons,
    warnings,
  };
}

export function checkOrderBudget(
  total: number,
  constraints: EffectiveConstraints
): {
  allowed: boolean;
  code?: "BUDGET_EXCEEDED";
  reason?: string;
  warning?: string;
} {
  if (constraints.requestBudget !== null && total > constraints.requestBudget) {
    return {
      allowed: false,
      code: "BUDGET_EXCEEDED",
      reason: `Order total ₹${total} exceeds your budget cap of ₹${constraints.requestBudget}`,
    };
  }
  if (constraints.profileBudget !== null && total > constraints.profileBudget) {
    return {
      allowed: true,
      warning: `Order total ₹${total} exceeds your default profile budget of ₹${constraints.profileBudget}`,
    };
  }
  return { allowed: true };
}

export function primaryGuardError(result: GuardResult): GuardReason | null {
  return result.reasons[0] ?? null;
}
