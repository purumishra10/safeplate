import { eq, ilike, inArray } from "drizzle-orm";
import { getUserProfile } from "@/lib/auth/service";
import { getDb } from "@/lib/db/client";
import { dishes, restaurants } from "@/lib/db/schema";
import type { City, Diet } from "./constants";
import { DomainError } from "./errors";
import { calculateDeliveryEta } from "./eta";
import {
  checkDish,
  isRestaurantOpenNow,
  mergeConstraints,
  type GuardDish,
  type GuardOptions,
  type GuardRestaurant,
} from "./guard";

// Explicit safe column selection: `description` is NEVER fetched, searched, or returned.
export const SAFE_RESTAURANT_COLUMNS = {
  id: restaurants.id,
  name: restaurants.name,
  city: restaurants.city,
  cuisine: restaurants.cuisine,
  lat: restaurants.lat,
  lng: restaurants.lng,
  rating: restaurants.rating,
  openHours: restaurants.openHours,
  isOpen: restaurants.isOpen,
  priceBand: restaurants.priceBand,
} as const;

export function toSafeRestaurant(r: GuardRestaurant): GuardRestaurant {
  return {
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    lat: r.lat,
    lng: r.lng,
    rating: r.rating,
    openHours: r.openHours,
    isOpen: r.isOpen,
    priceBand: r.priceBand,
  };
}

export interface UserSearchProfile {
  diet: Diet;
  allergens: string[];
  budget: number | null;
  city: City | string;
  lat: number;
  lng: number;
}

export interface SearchFilters {
  query?: string;
  cuisine?: string;
  vegOnly?: boolean;
  diet?: Diet;
  maxPrice?: number;
  minRating?: number;
  maxEtaMinutes?: number;
  minSpice?: number;
  maxSpice?: number;
  excludeAllergens?: string[];
}

export interface SearchDishResult {
  id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  eta_minutes: number;
  rating: number;
  warnings: string[];
}

export interface SearchRestaurantResult {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  distance_km: number;
  travel_minutes: number;
  min_price: number;
  min_eta_minutes: number;
  dishes: SearchDishResult[];
}

export interface SearchResult {
  restaurants: SearchRestaurantResult[];
  applied_constraints: {
    city: string;
    diet: Diet;
    allergens: string[];
    max_price: number | null;
    max_price_source: "request" | "profile" | null;
    cuisine: string | null;
    query: string | null;
    min_rating: number | null;
    max_eta_minutes: number | null;
    min_spice: number | null;
    max_spice: number | null;
  };
  total_matched_restaurants: number;
  empty_reason: string | null;
  close_matches?: string[];
}

export interface MenuDishResult {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  eta_minutes: number;
  rating: number;
  allowed: boolean;
  blocked_reasons: string[];
  blocked_codes: string[];
  warnings: string[];
}

export interface MenuResult {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    rating: number;
    open_hours: string;
    is_open: boolean;
    is_open_now: boolean;
    price_band: number;
    distance_km: number;
    travel_minutes: number;
  };
  applied_constraints: {
    city: string;
    diet: Diet;
    allergens: string[];
    profile_budget: number | null;
  };
  summary: {
    total_dishes: number;
    allowed_count: number;
    blocked_count: number;
  };
  dishes: MenuDishResult[];
}

const MAX_RESTAURANTS = 8;
const MAX_DISHES_PER_RESTAURANT = 5;
const STOP_WORDS = new Set([
  "the",
  "a",
  "an",
  "and",
  "or",
  "of",
  "for",
  "in",
  "at",
  "from",
  "with",
  "food",
  "dish",
  "dishes",
  "meal",
  "order",
]);

function normalizeToken(token: string): string {
  const cleaned = token.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (cleaned.length <= 3) return cleaned;
  if (cleaned.endsWith("ies") && cleaned.length > 4) {
    return `${cleaned.slice(0, -3)}y`;
  }
  if (cleaned.endsWith("s") && !cleaned.endsWith("ss")) {
    return cleaned.slice(0, -1);
  }
  return cleaned;
}

function tokenize(text: string): string[] {
  return text
    .split(/[^a-zA-Z0-9]+/)
    .map(normalizeToken)
    .filter((t) => t.length > 0);
}

function normalizePhrase(text: string): string {
  return tokenize(text).join(" ");
}

function matchesAllTokens(haystackTokens: Set<string>, haystackPhrase: string, queryTokens: string[]): boolean {
  return queryTokens.every(
    (qt) => haystackTokens.has(qt) || haystackPhrase.includes(qt)
  );
}

const QUERY_MODIFIER_WORDS = new Set([
  "spicy",
  "mild",
  "milder",
  "light",
  "veg",
  "vegetarian",
  "nonveg",
  "jain",
  "eggetarian",
  "lunch",
  "dinner",
  "breakfast",
  "snack",
  "food",
  "meal",
  "dish",
  "something",
  "please",
  "pls",
  "gluten",
  "free",
  "without",
  "no",
  "dairy",
  "peanut",
  "nut",
  "soy",
  "egg",
  "shellfish",
  "allergy",
  "allergic",
  "want",
  "get",
  "me",
  "a",
  "an",
  "the",
  "for",
  "to",
  "eat",
  "under",
  "below",
]);

function extractQuerySemantics(
  rawQuery: string,
  filters: SearchFilters
): {
  tokens: string[];
  diet?: Diet;
  vegOnly?: boolean;
  minSpice?: number;
  maxSpice?: number;
} {
  const allTokens = rawQuery ? tokenize(rawQuery) : [];
  if (allTokens.length === 0) {
    return {
      tokens: [],
      diet: filters.diet,
      vegOnly: filters.vegOnly,
      minSpice: filters.minSpice,
      maxSpice: filters.maxSpice,
    };
  }

  // Only strip modifier words when the entire query is modifier/meal words.
  // Keep explicit allergen dish names intact when combined with dish tokens (e.g. "egg fried rice", "peanut chikki").
  const nonModifierTokens = allTokens.filter(
    (t) => !QUERY_MODIFIER_WORDS.has(t)
  );

  let diet = filters.diet;
  let vegOnly = filters.vegOnly;
  let minSpice = filters.minSpice;
  let maxSpice = filters.maxSpice;

  const tokenSet = new Set(allTokens);
  if (!diet && tokenSet.has("jain")) diet = "jain";
  if (!vegOnly && (tokenSet.has("veg") || tokenSet.has("vegetarian"))) {
    vegOnly = true;
  }
  if (minSpice === undefined && tokenSet.has("spicy")) {
    minSpice = 4;
  }
  if (
    maxSpice === undefined &&
    (tokenSet.has("light") || tokenSet.has("mild") || tokenSet.has("milder"))
  ) {
    maxSpice = 2;
  }

  const DISH_INGREDIENT_TOKENS = new Set(["egg", "peanut", "dairy", "soy"]);
  const finalTokens =
    nonModifierTokens.length > 0
      ? allTokens.filter(
          (t) =>
            !QUERY_MODIFIER_WORDS.has(t) || DISH_INGREDIENT_TOKENS.has(t)
        )
      : [];

  return {
    tokens: finalTokens,
    diet,
    vegOnly,
    minSpice,
    maxSpice,
  };
}

export function filterAndRankRestaurants(
  rawRestaurants: readonly GuardRestaurant[],
  rawDishes: readonly GuardDish[],
  profile: UserSearchProfile,
  filters: SearchFilters = {},
  options?: GuardOptions
): SearchResult {
  const queryTrimmed = filters.query?.trim() ?? "";
  const querySemantics = extractQuerySemantics(queryTrimmed, filters);
  const effectiveMinSpice = querySemantics.minSpice;
  const effectiveMaxSpice = querySemantics.maxSpice;

  const constraints = mergeConstraints(profile, {
    diet: querySemantics.diet,
    vegOnly: querySemantics.vegOnly,
    excludeAllergens: filters.excludeAllergens,
    maxTotal: filters.maxPrice,
  });

  const activeMaxPrice =
    filters.maxPrice !== undefined
      ? filters.maxPrice
      : profile.budget !== null
        ? profile.budget
        : null;
  const maxPriceSource: "request" | "profile" | null =
    filters.maxPrice !== undefined
      ? "request"
      : profile.budget !== null
        ? "profile"
        : null;

  const cuisineNorm = filters.cuisine ? normalizePhrase(filters.cuisine) : "";
  const queryTokens = querySemantics.tokens;
  const hasQuery = queryTokens.length > 0;

  const cityLower = profile.city.trim().toLowerCase();
  const cityRestaurants = rawRestaurants
    .filter((r) => r.city.trim().toLowerCase() === cityLower)
    .map(toSafeRestaurant);

  const dishesByRestaurant = new Map<string, GuardDish[]>();
  for (const dish of rawDishes) {
    const list = dishesByRestaurant.get(dish.restaurantId);
    if (list) {
      list.push(dish);
    } else {
      dishesByRestaurant.set(dish.restaurantId, [dish]);
    }
  }

  let cuisineMatchedRestaurants = 0;
  let closedMatchedRestaurants = 0;
  let ratingFilteredRestaurants = 0;
  let textMatchedDishes = 0;
  let allergenBlocked = 0;
  let dietBlocked = 0;
  let closedBlocked = 0;
  let priceFiltered = 0;
  let etaFiltered = 0;
  let spiceFiltered = 0;
  const blockedAllergens = new Set<string>();

  const matchedRestaurants: SearchRestaurantResult[] = [];

  for (const restaurant of cityRestaurants) {
    if (cuisineNorm) {
      const rCuisineNorm = normalizePhrase(restaurant.cuisine);
      if (rCuisineNorm !== cuisineNorm && !rCuisineNorm.includes(cuisineNorm)) {
        continue;
      }
    }
    cuisineMatchedRestaurants += 1;

    const rTextTokens = new Set([
      ...tokenize(restaurant.name),
      ...tokenize(restaurant.cuisine),
    ]);
    const rTextPhrase = `${normalizePhrase(restaurant.name)} ${normalizePhrase(restaurant.cuisine)}`;
    const restaurantTextMatch = hasQuery
      ? matchesAllTokens(rTextTokens, rTextPhrase, queryTokens)
      : true;

    const openStatus = isRestaurantOpenNow(restaurant, options);
    if (!openStatus.open) {
      if (restaurantTextMatch || !hasQuery) {
        closedMatchedRestaurants += 1;
      }
      // Still inspect dishes for diagnostics only if no restaurant is open
      const rDishes = dishesByRestaurant.get(restaurant.id) ?? [];
      for (const dish of rDishes) {
        if (hasQuery && !restaurantTextMatch) {
          const dTokens = new Set(tokenize(dish.name));
          const dPhrase = normalizePhrase(dish.name);
          if (!matchesAllTokens(dTokens, dPhrase, queryTokens)) continue;
        }
        textMatchedDishes += 1;
        closedBlocked += 1;
      }
      continue;
    }

    if (
      filters.minRating !== undefined &&
      restaurant.rating < filters.minRating
    ) {
      ratingFilteredRestaurants += 1;
      continue;
    }

    const etaBase = calculateDeliveryEta(
      [],
      { lat: restaurant.lat, lng: restaurant.lng },
      { lat: profile.lat, lng: profile.lng }
    );

    const rDishes = dishesByRestaurant.get(restaurant.id) ?? [];
    const passingDishes: SearchDishResult[] = [];

    for (const dish of rDishes) {
      if (hasQuery && !restaurantTextMatch) {
        const dTokens = new Set(tokenize(dish.name));
        const dPhrase = normalizePhrase(dish.name);
        if (!matchesAllTokens(dTokens, dPhrase, queryTokens)) continue;
      }
      textMatchedDishes += 1;

      const guard = checkDish(dish, restaurant, constraints, options);
      if (!guard.allowed) {
        for (const reason of guard.reasons) {
          if (reason.code === "ALLERGEN_BLOCKED") {
            allergenBlocked += 1;
            if (reason.allergen) blockedAllergens.add(reason.allergen);
          } else if (reason.code === "DIET_VIOLATION") {
            dietBlocked += 1;
          } else if (reason.code === "RESTAURANT_CLOSED") {
            closedBlocked += 1;
          }
        }
        continue;
      }

      const dishEta = dish.prepMinutes + etaBase.travelMinutes;

      if (activeMaxPrice !== null && dish.price > activeMaxPrice) {
        priceFiltered += 1;
        continue;
      }
      if (
        filters.maxEtaMinutes !== undefined &&
        dishEta > filters.maxEtaMinutes
      ) {
        etaFiltered += 1;
        continue;
      }
      if (
        effectiveMinSpice !== undefined &&
        dish.spiceLevel < effectiveMinSpice
      ) {
        spiceFiltered += 1;
        continue;
      }
      if (
        effectiveMaxSpice !== undefined &&
        dish.spiceLevel > effectiveMaxSpice
      ) {
        spiceFiltered += 1;
        continue;
      }

      passingDishes.push({
        id: dish.id,
        name: dish.name,
        veg_type: dish.vegType,
        jain_friendly: dish.jainFriendly,
        spice_level: dish.spiceLevel,
        allergens: [...dish.allergens],
        price: dish.price,
        prep_minutes: dish.prepMinutes,
        eta_minutes: dishEta,
        rating: dish.rating,
        warnings: guard.warnings,
      });
    }

    if (passingDishes.length === 0) continue;

    passingDishes.sort((a, b) => {
      if (b.rating !== a.rating) return b.rating - a.rating;
      if (a.price !== b.price) return a.price - b.price;
      if (a.eta_minutes !== b.eta_minutes) return a.eta_minutes - b.eta_minutes;
      return a.id.localeCompare(b.id);
    });

    const seenNames = new Set<string>();
    const dedupedDishes: SearchDishResult[] = [];
    for (const dish of passingDishes) {
      const key = dish.name.trim().toLowerCase();
      if (seenNames.has(key)) continue;
      seenNames.add(key);
      dedupedDishes.push(dish);
      if (dedupedDishes.length >= MAX_DISHES_PER_RESTAURANT) break;
    }

    const minPrice = Math.min(...dedupedDishes.map((d) => d.price));
    const minEta = Math.min(...dedupedDishes.map((d) => d.eta_minutes));

    matchedRestaurants.push({
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      rating: restaurant.rating,
      open_hours: restaurant.openHours,
      is_open: restaurant.isOpen,
      price_band: restaurant.priceBand,
      distance_km: etaBase.distanceKm,
      travel_minutes: etaBase.travelMinutes,
      min_price: minPrice,
      min_eta_minutes: minEta,
      dishes: dedupedDishes,
    });
  }

  matchedRestaurants.sort((a, b) => {
    if (b.rating !== a.rating) return b.rating - a.rating;
    if (a.min_price !== b.min_price) return a.min_price - b.min_price;
    if (a.min_eta_minutes !== b.min_eta_minutes) {
      return a.min_eta_minutes - b.min_eta_minutes;
    }
    return a.id.localeCompare(b.id);
  });

  const totalMatched = matchedRestaurants.length;
  const topRestaurants = matchedRestaurants.slice(0, MAX_RESTAURANTS);

  let emptyReason: string | null = null;
  let closeMatches: string[] | undefined;

  if (totalMatched === 0) {
    if (cuisineNorm && cuisineMatchedRestaurants === 0) {
      emptyReason = `No ${filters.cuisine} restaurants are available in ${profile.city}.`;
    } else if (hasQuery && textMatchedDishes === 0) {
      emptyReason = `No restaurants or dishes matching "${queryTrimmed}" were found in ${profile.city}.`;
      const meaningfulTokens = queryTokens.filter(
        (t) => t.length >= 3 && !STOP_WORDS.has(t) && !/^\d+$/.test(t)
      );
      if (meaningfulTokens.length > 0) {
        const candidates = cityRestaurants
          .filter((r) => isRestaurantOpenNow(r, options).open)
          .map((r) => {
            const nameTokens = new Set([
              ...tokenize(r.name),
              ...tokenize(r.cuisine),
            ]);
            const overlap = meaningfulTokens.filter((t) =>
              nameTokens.has(t)
            ).length;
            return { restaurant: r, overlap };
          })
          .filter((c) => c.overlap > 0)
          .sort(
            (a, b) =>
              b.overlap - a.overlap ||
              b.restaurant.rating - a.restaurant.rating
          )
          .slice(0, 3)
          .map((c) => c.restaurant.name);
        if (candidates.length > 0) {
          closeMatches = candidates;
        }
      }
    } else if (closedMatchedRestaurants > 0 && closedBlocked > 0 && allergenBlocked === 0 && dietBlocked === 0 && priceFiltered === 0 && etaFiltered === 0 && spiceFiltered === 0) {
      emptyReason = `Matching restaurants in ${profile.city} are currently closed and not accepting orders.`;
    } else if (ratingFilteredRestaurants > 0 && textMatchedDishes === 0) {
      emptyReason = `No restaurants in ${profile.city} met the minimum rating of ${filters.minRating}.`;
    } else {
      const reasons: string[] = [];
      if (allergenBlocked > 0) {
        const list = Array.from(blockedAllergens).sort().join(", ");
        reasons.push(
          `${allergenBlocked} dish(es) blocked by allergen rule (${list || "allergen"})`
        );
      }
      if (dietBlocked > 0) {
        reasons.push(
          `${dietBlocked} dish(es) excluded by ${constraints.diet} diet`
        );
      }
      if (closedBlocked > 0) {
        reasons.push(`${closedBlocked} dish(es) at closed restaurant(s)`);
      }
      if (priceFiltered > 0 && activeMaxPrice !== null) {
        reasons.push(
          `${priceFiltered} safe dish(es) exceeded max price ₹${activeMaxPrice}`
        );
      }
      if (etaFiltered > 0 && filters.maxEtaMinutes !== undefined) {
        reasons.push(
          `${etaFiltered} safe dish(es) exceeded max ETA ${filters.maxEtaMinutes} min`
        );
      }
      if (spiceFiltered > 0) {
        reasons.push(`${spiceFiltered} safe dish(es) did not match spice filter`);
      }
      emptyReason =
        reasons.length > 0
          ? `No safe matching dishes in ${profile.city}: ${reasons.join("; ")}.`
          : `No matching dishes found in ${profile.city} with the current filters.`;
    }
  }

  return {
    restaurants: topRestaurants,
    applied_constraints: {
      city: profile.city,
      diet: constraints.diet,
      allergens: constraints.allergens,
      max_price: activeMaxPrice,
      max_price_source: maxPriceSource,
      cuisine: filters.cuisine ?? null,
      query: queryTrimmed || null,
      min_rating: filters.minRating ?? null,
      max_eta_minutes: filters.maxEtaMinutes ?? null,
      min_spice: effectiveMinSpice ?? null,
      max_spice: effectiveMaxSpice ?? null,
    },
    total_matched_restaurants: totalMatched,
    empty_reason: emptyReason,
    ...(closeMatches ? { close_matches: closeMatches } : {}),
  };
}

export interface MenuFilterOverrides {
  diet?: Diet;
  excludeAllergens?: string[];
}

export function buildRestaurantMenu(
  rawRestaurant: GuardRestaurant,
  rawDishes: readonly GuardDish[],
  profile: UserSearchProfile,
  options?: GuardOptions,
  overrides?: MenuFilterOverrides
): MenuResult {
  const safeRestaurant = toSafeRestaurant(rawRestaurant);
  const constraints = mergeConstraints(profile, {
    diet: overrides?.diet,
    excludeAllergens: overrides?.excludeAllergens,
  });
  const openStatus = isRestaurantOpenNow(safeRestaurant, options);
  const etaBase = calculateDeliveryEta(
    [],
    { lat: safeRestaurant.lat, lng: safeRestaurant.lng },
    { lat: profile.lat, lng: profile.lng }
  );

  const menuDishes: MenuDishResult[] = rawDishes.map((dish) => {
    const guard = checkDish(dish, safeRestaurant, constraints, options);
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
      warnings: guard.warnings,
    };
  });

  menuDishes.sort((a, b) => {
    if (a.allowed !== b.allowed) return a.allowed ? -1 : 1;
    if (b.rating !== a.rating) return b.rating - a.rating;
    if (a.price !== b.price) return a.price - b.price;
    return a.id.localeCompare(b.id);
  });

  const allowedCount = menuDishes.filter((d) => d.allowed).length;

  return {
    restaurant: {
      id: safeRestaurant.id,
      name: safeRestaurant.name,
      city: safeRestaurant.city,
      cuisine: safeRestaurant.cuisine,
      rating: safeRestaurant.rating,
      open_hours: safeRestaurant.openHours,
      is_open: safeRestaurant.isOpen,
      is_open_now: openStatus.open,
      price_band: safeRestaurant.priceBand,
      distance_km: etaBase.distanceKm,
      travel_minutes: etaBase.travelMinutes,
    },
    applied_constraints: {
      city: profile.city,
      diet: constraints.diet,
      allergens: constraints.allergens,
      profile_budget: profile.budget,
    },
    summary: {
      total_dishes: menuDishes.length,
      allowed_count: allowedCount,
      blocked_count: menuDishes.length - allowedCount,
    },
    dishes: menuDishes,
  };
}

export async function searchRestaurantsForUser(
  userId: string,
  filters: SearchFilters = {},
  options?: GuardOptions
): Promise<SearchResult> {
  const profile = await getUserProfile(userId);
  if (!profile) {
    throw new DomainError("NOT_FOUND", "Profile not found for user", 404);
  }

  const db = getDb();
  const cityRestaurants = await db
    .select(SAFE_RESTAURANT_COLUMNS)
    .from(restaurants)
    .where(ilike(restaurants.city, profile.city));

  const restaurantIds = cityRestaurants.map((r) => r.id);
  const cityDishes =
    restaurantIds.length > 0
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
          .where(inArray(dishes.restaurantId, restaurantIds))
      : [];

  return filterAndRankRestaurants(
    cityRestaurants,
    cityDishes,
    profile,
    filters,
    options
  );
}

export async function getRestaurantMenuForUser(
  userId: string,
  restaurantId: string,
  options?: GuardOptions,
  overrides?: MenuFilterOverrides
): Promise<MenuResult> {
  const profile = await getUserProfile(userId);
  if (!profile) {
    throw new DomainError("NOT_FOUND", "Profile not found for user", 404);
  }

  const db = getDb();
  const found = await db
    .select(SAFE_RESTAURANT_COLUMNS)
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);

  if (found.length === 0) {
    throw new DomainError(
      "NOT_FOUND",
      `Restaurant "${restaurantId}" was not found`,
      404
    );
  }

  const restaurantDishes = await db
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
    .where(eq(dishes.restaurantId, restaurantId));

  return buildRestaurantMenu(
    found[0],
    restaurantDishes,
    profile,
    options,
    overrides
  );
}
