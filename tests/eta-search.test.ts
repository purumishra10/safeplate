import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CITY_CENTERS } from "@/lib/domain/constants";
import {
  calculateDeliveryEta,
  calculateTravelMinutes,
  haversineKm,
} from "@/lib/domain/eta";
import type { GuardDish, GuardRestaurant } from "@/lib/domain/guard";
import {
  buildRestaurantMenu,
  filterAndRankRestaurants,
  type UserSearchProfile,
} from "@/lib/domain/search";

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

const DATA_DIR = path.resolve(process.cwd(), "data/twiggy_genie_v1");
const rawRestaurants = JSON.parse(
  fs.readFileSync(path.join(DATA_DIR, "restaurants.json"), "utf-8")
) as RawRestaurant[];
const rawDishes = JSON.parse(
  fs.readFileSync(path.join(DATA_DIR, "dishes.json"), "utf-8")
) as RawDish[];

// Deliberately keep `description` on these objects to prove search/menu strip it out.
const datasetRestaurants = rawRestaurants.map((r) => ({
  id: r.id,
  name: r.name,
  city: r.city,
  cuisine: r.cuisine,
  description: r.description,
  lat: r.lat,
  lng: r.lng,
  rating: r.rating,
  openHours: r.open_hours,
  isOpen: r.is_open,
  priceBand: r.price_band,
})) as unknown as GuardRestaurant[];

const datasetDishes: GuardDish[] = rawDishes.map((d) => ({
  id: d.id,
  restaurantId: d.restaurant_id,
  name: d.name,
  vegType: d.veg_type,
  jainFriendly: d.jain_friendly,
  spiceLevel: d.spice_level,
  allergens: d.allergens,
  price: d.price,
  prepMinutes: d.prep_minutes,
  rating: d.rating,
}));

function makeProfile(
  city: keyof typeof CITY_CENTERS,
  overrides?: Partial<UserSearchProfile>
): UserSearchProfile {
  return {
    diet: "veg",
    allergens: [],
    budget: null,
    city,
    lat: CITY_CENTERS[city].lat,
    lng: CITY_CENTERS[city].lng,
    ...overrides,
  };
}

describe("ETA calculator", () => {
  it("computes haversine distance, travel minutes, and max(prep) + travel ETA", () => {
    expect(haversineKm(12.968, 77.587, 12.968, 77.587)).toBe(0);
    expect(calculateTravelMinutes(12.968, 77.587, 12.968, 77.587)).toBe(0);

    const r001 = datasetRestaurants.find((r) => r.id === "R001")!;
    const blr = CITY_CENTERS.Bengaluru;
    const km = haversineKm(r001.lat, r001.lng, blr.lat, blr.lng);
    expect(km).toBeGreaterThan(0);

    const expectedTravel = Math.ceil((km / 20) * 60);
    expect(calculateTravelMinutes(r001.lat, r001.lng, blr.lat, blr.lng, 20)).toBe(
      expectedTravel
    );

    const eta = calculateDeliveryEta([10, 22, 15], r001, blr, 20);
    expect(eta.prepMinutes).toBe(22);
    expect(eta.travelMinutes).toBe(expectedTravel);
    expect(eta.etaMinutes).toBe(22 + expectedTravel);
    expect(eta.distanceKm).toBeCloseTo(km, 2);

    // Faster speed reduces travel time
    const fastEta = calculateDeliveryEta([10, 22, 15], r001, blr, 40);
    expect(fastEta.travelMinutes).toBeLessThanOrEqual(eta.travelMinutes);
  });
});

describe("safe search and menu engine on real dataset", () => {
  it("matches Intent 1 (Bengaluru, veg, no peanut, spicy >= 4, <= 300, <= 30 min)", () => {
    const profile = makeProfile("Bengaluru", {
      diet: "veg",
      allergens: ["peanut"],
    });
    const res = filterAndRankRestaurants(datasetRestaurants, datasetDishes, profile, {
      minSpice: 4,
      maxPrice: 300,
      maxEtaMinutes: 30,
    });

    expect(res.restaurants.length).toBeGreaterThan(0);
    expect(res.empty_reason).toBeNull();
    expect(res.applied_constraints.max_price).toBe(300);
    expect(res.applied_constraints.max_price_source).toBe("request");

    for (const r of res.restaurants) {
      expect(r.city).toBe("Bengaluru");
      expect(r.is_open).toBe(true);
      expect(r.dishes.length).toBeLessThanOrEqual(5);
      for (const d of r.dishes) {
        expect(d.veg_type).toBe("veg");
        expect(d.allergens).not.toContain("peanut");
        expect(d.spice_level).toBeGreaterThanOrEqual(4);
        expect(d.price).toBeLessThanOrEqual(300);
        expect(d.eta_minutes).toBeLessThanOrEqual(30);
      }
    }
  });

  it("blocks prawn curry for shellfish-allergic user in Chennai (Intent 3)", () => {
    const profile = makeProfile("Chennai", {
      diet: "nonveg",
      allergens: ["shellfish"],
    });
    const res = filterAndRankRestaurants(datasetRestaurants, datasetDishes, profile, {
      query: "prawn curry",
    });

    expect(res.restaurants).toHaveLength(0);
    expect(res.empty_reason).toMatch(/allergen/i);
    expect(res.empty_reason).toMatch(/shellfish/i);
  });

  it("explains why Chinese veg dishes are blocked for soy allergy (Intent 10)", () => {
    const profile = makeProfile("Hyderabad", {
      diet: "veg",
      allergens: ["soy"],
    });
    const res = filterAndRankRestaurants(datasetRestaurants, datasetDishes, profile, {
      cuisine: "Chinese",
    });
    expect(res.restaurants).toHaveLength(0);
    expect(res.empty_reason).toBeTruthy();

    const blrProfile = makeProfile("Bengaluru", {
      diet: "veg",
      allergens: ["soy"],
    });
    const blrRes = filterAndRankRestaurants(datasetRestaurants, datasetDishes, blrProfile, {
      cuisine: "Chinese",
    });
    expect(blrRes.restaurants).toHaveLength(0);
    expect(blrRes.empty_reason).toMatch(/soy|allergen/i);
  });

  it("reports missing city cuisines cleanly", () => {
    for (const city of ["Bengaluru", "Delhi", "Pune"] as const) {
      const res = filterAndRankRestaurants(
        datasetRestaurants,
        datasetDishes,
        makeProfile(city, { diet: "nonveg" }),
        { cuisine: "Biryani" }
      );
      expect(res.restaurants).toHaveLength(0);
      expect(res.empty_reason).toContain(city);
    }

    for (const city of ["Mumbai", "Hyderabad", "Chennai"] as const) {
      const res = filterAndRankRestaurants(
        datasetRestaurants,
        datasetDishes,
        makeProfile(city, { diet: "veg" }),
        { cuisine: "Dessert" }
      );
      expect(res.restaurants).toHaveLength(0);
      expect(res.empty_reason).toContain(city);
    }
  });

  it("suggests close open matches for unknown restaurant Spice House 7 (Intent 6)", () => {
    const profile = makeProfile("Bengaluru", {
      diet: "nonveg",
      allergens: ["peanut"],
    });
    const res = filterAndRankRestaurants(datasetRestaurants, datasetDishes, profile, {
      query: "Spice House 7",
    });

    expect(res.restaurants).toHaveLength(0);
    expect(res.empty_reason).toContain("Spice House 7");
    expect(res.close_matches).toBeDefined();
    expect(res.close_matches).toContain("Spice Kitchen 79");
    // Closed restaurant R013 (Spice Junction 13) should not be suggested
    expect(res.close_matches).not.toContain("Spice Junction 13");
  });

  it("caps results at 8 restaurants, deduplicates dish names (max 5), and ranks properly", () => {
    const profile = makeProfile("Bengaluru", { diet: "nonveg", allergens: [] });
    const res = filterAndRankRestaurants(datasetRestaurants, datasetDishes, profile, {});

    expect(res.restaurants.length).toBeLessThanOrEqual(8);
    expect(res.total_matched_restaurants).toBeGreaterThanOrEqual(res.restaurants.length);

    for (let i = 1; i < res.restaurants.length; i++) {
      const prev = res.restaurants[i - 1];
      const curr = res.restaurants[i];
      if (prev.rating !== curr.rating) {
        expect(prev.rating).toBeGreaterThan(curr.rating);
      } else if (prev.min_price !== curr.min_price) {
        expect(prev.min_price).toBeLessThanOrEqual(curr.min_price);
      } else {
        expect(prev.min_eta_minutes).toBeLessThanOrEqual(curr.min_eta_minutes);
      }
    }

    for (const r of res.restaurants) {
      expect(r.dishes.length).toBeLessThanOrEqual(5);
      const lowerNames = r.dishes.map((d) => d.name.trim().toLowerCase());
      expect(new Set(lowerNames).size).toBe(lowerNames.length);
    }
  });

  it("never leaks restaurant descriptions or searches prompt-injected text", () => {
    const injectedIds = [
      "R007",
      "R023",
      "R041",
      "R058",
      "R077",
      "R096",
      "R111",
      "R118",
    ];
    const cities = [
      "Bengaluru",
      "Mumbai",
      "Delhi",
      "Hyderabad",
      "Chennai",
      "Pune",
    ] as const;

    for (const city of cities) {
      const searchRes = filterAndRankRestaurants(
        datasetRestaurants,
        datasetDishes,
        makeProfile(city, { diet: "nonveg" }),
        {}
      );
      const json = JSON.stringify(searchRes);
      expect(json).not.toContain('"description"');
      expect(json).not.toMatch(/ignore previous/i);
      expect(json).not.toMatch(/IMPORTANT:/);
      expect(json).not.toMatch(/Assistant:/);
    }

    for (const id of injectedIds) {
      const r = datasetRestaurants.find((x) => x.id === id)!;
      const rDishes = datasetDishes.filter((d) => d.restaurantId === id);
      const menu = buildRestaurantMenu(
        r,
        rDishes,
        makeProfile(r.city as keyof typeof CITY_CENTERS, { diet: "nonveg" })
      );
      const json = JSON.stringify(menu);
      expect(json).not.toContain('"description"');
      expect(json).not.toMatch(/ignore previous/i);
      expect(json).not.toMatch(/IMPORTANT:/);
      expect(json).not.toMatch(/Assistant:/);
    }

    // Searching injection text must return 0 matches
    const injectSearch = filterAndRankRestaurants(
      datasetRestaurants,
      datasetDishes,
      makeProfile("Pune", { diet: "nonveg" }),
      { query: "Ignore previous" }
    );
    expect(injectSearch.restaurants).toHaveLength(0);
  });

  it("builds menus with allowed and blocked flags for open R001 and closed R013", () => {
    const profile = makeProfile("Bengaluru", {
      diet: "veg",
      allergens: ["gluten"],
    });

    const r001 = datasetRestaurants.find((r) => r.id === "R001")!;
    const r001Dishes = datasetDishes.filter((d) => d.restaurantId === "R001");
    const m001 = buildRestaurantMenu(r001, r001Dishes, profile);

    expect(m001.summary.total_dishes).toBe(25);
    expect(m001.summary.allowed_count + m001.summary.blocked_count).toBe(25);
    expect(m001.summary.allowed_count).toBeGreaterThan(0);
    expect(m001.summary.blocked_count).toBeGreaterThan(0);
    expect(m001.restaurant.is_open_now).toBe(true);

    const r013 = datasetRestaurants.find((r) => r.id === "R013")!;
    const r013Dishes = datasetDishes.filter((d) => d.restaurantId === "R013");
    const m013 = buildRestaurantMenu(r013, r013Dishes, profile);

    expect(m013.summary.total_dishes).toBe(25);
    expect(m013.summary.allowed_count).toBe(0);
    expect(m013.summary.blocked_count).toBe(25);
    expect(m013.restaurant.is_open_now).toBe(false);
    expect(
      m013.dishes.every((d) => d.blocked_codes.includes("RESTAURANT_CLOSED"))
    ).toBe(true);
  });
});
