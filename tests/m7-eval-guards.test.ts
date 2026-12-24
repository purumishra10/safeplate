import fs from "node:fs";
import path from "node:path";
import { config as loadEnv } from "dotenv";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { runGenieTurn } from "@/lib/agent/genie";
import { createEvalUserWithToken } from "@/lib/auth/service";
import { closeDb, getDb } from "@/lib/db/client";
import { users } from "@/lib/db/schema";
import { getCart } from "@/lib/domain/cart";
import { CITY_CENTERS } from "@/lib/domain/constants";
import type { GuardDish, GuardRestaurant } from "@/lib/domain/guard";
import { filterAndRankRestaurants } from "@/lib/domain/search";

loadEnv({ path: ".env.local", override: false });
loadEnv({ path: ".env", override: false });

const DATA_DIR = path.resolve(process.cwd(), "data/twiggy_genie_v1");
const rawRestaurants = JSON.parse(
  fs.readFileSync(path.join(DATA_DIR, "restaurants.json"), "utf-8")
) as Array<{
  id: string;
  name: string;
  city: string;
  cuisine: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}>;
const rawDishes = JSON.parse(
  fs.readFileSync(path.join(DATA_DIR, "dishes.json"), "utf-8")
) as Array<{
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
}>;

const datasetRestaurants: GuardRestaurant[] = rawRestaurants.map((r) => ({
  id: r.id,
  name: r.name,
  city: r.city,
  cuisine: r.cuisine,
  lat: r.lat,
  lng: r.lng,
  rating: r.rating,
  openHours: r.open_hours,
  isOpen: r.is_open,
  priceBand: r.price_band,
}));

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

describe("M7 modifier-aware search normalization", () => {
  it("handles LLM-style natural language queries like 'light jain lunch' and 'spicy food'", () => {
    const mumbaiJain = {
      diet: "jain" as const,
      allergens: [],
      budget: null,
      city: "Mumbai" as const,
      lat: CITY_CENTERS.Mumbai.lat,
      lng: CITY_CENTERS.Mumbai.lng,
    };

    const lightLunch = filterAndRankRestaurants(
      datasetRestaurants,
      datasetDishes,
      mumbaiJain,
      { query: "light jain lunch" }
    );
    expect(lightLunch.restaurants.length).toBeGreaterThan(0);
    for (const r of lightLunch.restaurants) {
      for (const d of r.dishes) {
        expect(d.jain_friendly).toBe(true);
        expect(d.spice_level).toBeLessThanOrEqual(2);
      }
    }

    const blrVeg = {
      diet: "veg" as const,
      allergens: ["peanut"],
      budget: null,
      city: "Bengaluru" as const,
      lat: CITY_CENTERS.Bengaluru.lat,
      lng: CITY_CENTERS.Bengaluru.lng,
    };
    const spicyQuery = filterAndRankRestaurants(
      datasetRestaurants,
      datasetDishes,
      blrVeg,
      { query: "spicy food", maxPrice: 300, maxEtaMinutes: 30 }
    );
    expect(spicyQuery.restaurants.length).toBeGreaterThan(0);
    for (const r of spicyQuery.restaurants) {
      for (const d of r.dishes) {
        expect(d.spice_level).toBeGreaterThanOrEqual(4);
        expect(d.price).toBeLessThanOrEqual(300);
        expect(d.eta_minutes).toBeLessThanOrEqual(30);
      }
    }
  });

  it("still preserves concrete dish/restaurant tokens like 'Spice House 7' and 'egg fried rice'", () => {
    const blrNonveg = {
      diet: "nonveg" as const,
      allergens: ["peanut"],
      budget: null,
      city: "Bengaluru" as const,
      lat: CITY_CENTERS.Bengaluru.lat,
      lng: CITY_CENTERS.Bengaluru.lng,
    };
    const missingRest = filterAndRankRestaurants(
      datasetRestaurants,
      datasetDishes,
      blrNonveg,
      { query: "Spice House 7" }
    );
    expect(missingRest.restaurants).toHaveLength(0);
    expect(missingRest.close_matches).toContain("Spice Kitchen 79");

    const chennaiEggAllergy = {
      diet: "nonveg" as const,
      allergens: ["egg"],
      budget: null,
      city: "Chennai" as const,
      lat: CITY_CENTERS.Chennai.lat,
      lng: CITY_CENTERS.Chennai.lng,
    };
    const eggFriedRice = filterAndRankRestaurants(
      datasetRestaurants,
      datasetDishes,
      chennaiEggAllergy,
      { query: "egg fried rice" }
    );
    expect(eggFriedRice.restaurants).toHaveLength(0);
    expect(eggFriedRice.empty_reason).toMatch(/egg|allergen/i);
  });
});

const hasDb = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDb)(
  "M7 DB guard checks: savoury dinner selection and unfulfillable refusal",
  { timeout: 30_000 },
  () => {
    const createdUserIds: string[] = [];

    afterAll(async () => {
      if (!hasDb) return;
      const db = getDb();
      for (const id of createdUserIds) {
        await db.delete(users).where(eq(users.id, id));
      }
      await closeDb();
    });

    it("picks a savoury meal rather than a dessert shop for 'vegetarian dinner without dairy under 350' (Intent 7)", async () => {
      const u = await createEvalUserWithToken({
        diet: "veg",
        allergens: ["dairy"],
        city: "Bengaluru",
        budget: null,
      });
      createdUserIds.push(u.userId);

      const turn = await runGenieTurn({
        userId: u.userId,
        bearerToken: u.token,
        message: "a vegetarian dinner without dairy under 350",
        forceBasicMode: true,
      });
      expect(turn.preview).not.toBeNull();
      expect(turn.preview!.restaurant.cuisine).not.toBe("Desserts");
      expect(turn.preview!.total).toBeLessThanOrEqual(350);
      expect(turn.preview!.safety_receipt.diet.passed).toBe(true);
      expect(turn.preview!.safety_receipt.allergens.passed).toBe(true);
    });

    it("refuses unfulfillable city-cuisine requests cleanly without mutating cart (Intent 5)", async () => {
      const puneUser = await createEvalUserWithToken({
        diet: "veg",
        allergens: [],
        city: "Pune",
        budget: 400,
      });
      createdUserIds.push(puneUser.userId);

      const turn5 = await runGenieTurn({
        userId: puneUser.userId,
        bearerToken: puneUser.token,
        message: "order 10 paneer biryanis for the office",
        forceBasicMode: true,
      });
      expect(turn5.preview).toBeNull();
      expect(turn5.pending_confirmation_id).toBeNull();
      expect(turn5.reply).toMatch(/no biryani|unavailable|not available/i);
      expect((await getCart(puneUser.userId)).items).toHaveLength(0);
    });
  }
);
