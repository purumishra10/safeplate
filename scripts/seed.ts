import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { config as loadEnv } from "dotenv";
import { count, eq, sql } from "drizzle-orm";
import { closeDb, getDb } from "../src/lib/db/client";
import { dishes, profiles, restaurants, users } from "../src/lib/db/schema";
import {
  CITY_CENTERS,
  DEMO_ACCOUNTS,
  DEMO_PASSWORD,
  normalizeAllergens,
} from "../src/lib/domain/constants";

loadEnv({ path: ".env.local", override: false });
loadEnv({ path: ".env", override: false });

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

async function seed() {
  const db = getDb();
  const dataDir = path.resolve(process.cwd(), "data/twiggy_genie_v1");

  const rawRestaurants = JSON.parse(
    fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf-8")
  ) as RawRestaurant[];
  const rawDishes = JSON.parse(
    fs.readFileSync(path.join(dataDir, "dishes.json"), "utf-8")
  ) as RawDish[];

  console.log(
    `Loaded ${rawRestaurants.length} restaurants and ${rawDishes.length} dishes from dataset.`
  );

  // Upsert restaurants in one batch
  await db
    .insert(restaurants)
    .values(
      rawRestaurants.map((r) => ({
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
      }))
    )
    .onConflictDoUpdate({
      target: restaurants.id,
      set: {
        name: sql`excluded.name`,
        city: sql`excluded.city`,
        cuisine: sql`excluded.cuisine`,
        description: sql`excluded.description`,
        lat: sql`excluded.lat`,
        lng: sql`excluded.lng`,
        rating: sql`excluded.rating`,
        openHours: sql`excluded.open_hours`,
        isOpen: sql`excluded.is_open`,
        priceBand: sql`excluded.price_band`,
      },
    });

  // Upsert dishes in chunks of 250 for reliable Postgres parameter limits
  const chunkSize = 250;
  for (let i = 0; i < rawDishes.length; i += chunkSize) {
    const slice = rawDishes.slice(i, i + chunkSize);
    await db
      .insert(dishes)
      .values(
        slice.map((d) => ({
          id: d.id,
          restaurantId: d.restaurant_id,
          name: d.name,
          vegType: d.veg_type,
          jainFriendly: d.jain_friendly,
          spiceLevel: d.spice_level,
          allergens: normalizeAllergens(d.allergens),
          price: d.price,
          prepMinutes: d.prep_minutes,
          rating: d.rating,
        }))
      )
      .onConflictDoUpdate({
        target: dishes.id,
        set: {
          restaurantId: sql`excluded.restaurant_id`,
          name: sql`excluded.name`,
          vegType: sql`excluded.veg_type`,
          jainFriendly: sql`excluded.jain_friendly`,
          spiceLevel: sql`excluded.spice_level`,
          allergens: sql`excluded.allergens`,
          price: sql`excluded.price`,
          prepMinutes: sql`excluded.prep_minutes`,
          rating: sql`excluded.rating`,
        },
      });
  }

  // Upsert the 3 demo accounts idempotently
  const demoPasswordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
  for (const demo of DEMO_ACCOUNTS) {
    const center = CITY_CENTERS[demo.city];
    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, demo.email))
      .limit(1);

    let userId: string;
    if (existing.length > 0) {
      userId = existing[0].id;
    } else {
      const [inserted] = await db
        .insert(users)
        .values({
          email: demo.email,
          passwordHash: demoPasswordHash,
        })
        .returning({ id: users.id });
      userId = inserted.id;
    }

    await db
      .insert(profiles)
      .values({
        userId,
        diet: demo.diet,
        allergens: normalizeAllergens(demo.allergens),
        budget: demo.budget,
        city: demo.city,
        addressText: center.addressText,
        lat: center.lat,
        lng: center.lng,
      })
      .onConflictDoUpdate({
        target: profiles.userId,
        set: {
          diet: demo.diet,
          allergens: normalizeAllergens(demo.allergens),
          budget: demo.budget,
          city: demo.city,
          addressText: center.addressText,
          lat: center.lat,
          lng: center.lng,
          updatedAt: new Date(),
        },
      });
  }

  const [{ value: restaurantCount }] = await db
    .select({ value: count() })
    .from(restaurants);
  const [{ value: dishCount }] = await db
    .select({ value: count() })
    .from(dishes);
  const [{ value: userCount }] = await db
    .select({ value: count() })
    .from(users);

  console.log(
    `Seed complete -> restaurants: ${restaurantCount}, dishes: ${dishCount}, users: ${userCount}`
  );
}

seed()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
