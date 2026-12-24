import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  apiTokens,
  confirmations,
  orderItems,
  orders,
  profiles,
  users,
} from "@/lib/db/schema";
import { computeCartHash } from "@/lib/domain/cart";
import {
  CITY_CENTERS,
  DEMO_ACCOUNTS,
  DEMO_PASSWORD,
  normalizeAllergens,
  type City,
  type Diet,
} from "@/lib/domain/constants";
import { DomainError } from "@/lib/domain/errors";
import { searchRestaurantsForUser } from "@/lib/domain/search";
import { hashPassword, verifyPassword } from "./password";
import {
  MCP_TOKEN_EXPIRY,
  generateRawApiToken,
  hashApiToken,
} from "./tokens";

export interface UserProfileView {
  userId: string;
  email: string | null;
  diet: Diet;
  allergens: string[];
  budget: number | null;
  city: City;
  addressText: string;
  lat: number;
  lng: number;
}

export async function getUserProfile(
  userId: string
): Promise<UserProfileView | null> {
  const db = getDb();
  const rows = await db
    .select({
      userId: users.id,
      email: users.email,
      diet: profiles.diet,
      allergens: profiles.allergens,
      budget: profiles.budget,
      city: profiles.city,
      addressText: profiles.addressText,
      lat: profiles.lat,
      lng: profiles.lng,
    })
    .from(users)
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .where(eq(users.id, userId))
    .limit(1);

  if (rows.length === 0) return null;
  const row = rows[0];
  return {
    userId: row.userId,
    email: row.email,
    diet: row.diet as Diet,
    allergens: row.allergens,
    budget: row.budget,
    city: row.city as City,
    addressText: row.addressText,
    lat: row.lat,
    lng: row.lng,
  };
}

export async function signupUser(input: {
  email: string;
  password: string;
  diet: Diet;
  allergens: string[];
  budget: number | null;
  city: City;
  addressText?: string;
}): Promise<UserProfileView> {
  const db = getDb();
  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, input.email))
    .limit(1);

  if (existing.length > 0) {
    throw new DomainError(
      "VALIDATION",
      "An account with this email already exists.",
      409
    );
  }

  const passwordHash = await hashPassword(input.password);
  const center = CITY_CENTERS[input.city];
  const addressText = input.addressText?.trim() || center.addressText;
  const allergens = normalizeAllergens(input.allergens);

  const userId = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(users)
      .values({
        email: input.email,
        passwordHash,
      })
      .returning({ id: users.id });

    await tx.insert(profiles).values({
      userId: created.id,
      diet: input.diet,
      allergens,
      budget: input.budget,
      city: input.city,
      addressText,
      lat: center.lat,
      lng: center.lng,
    });

    return created.id;
  });

  return {
    userId,
    email: input.email,
    diet: input.diet,
    allergens,
    budget: input.budget,
    city: input.city,
    addressText,
    lat: center.lat,
    lng: center.lng,
  };
}

export async function authenticateUser(
  email: string,
  password: string
): Promise<UserProfileView> {
  const db = getDb();
  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      passwordHash: users.passwordHash,
    })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (rows.length === 0 || !rows[0].passwordHash) {
    throw new DomainError("UNAUTHORIZED", "Invalid email or password.", 401);
  }

  const valid = await verifyPassword(password, rows[0].passwordHash);
  if (!valid) {
    throw new DomainError("UNAUTHORIZED", "Invalid email or password.", 401);
  }

  const profile = await getUserProfile(rows[0].id);
  if (!profile) {
    throw new DomainError("NOT_FOUND", "Profile not found for user.", 404);
  }
  return profile;
}

async function ensureDemoUsualHistory(profile: UserProfileView): Promise<void> {
  try {
    const db = getDb();
    const existing = await db
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.userId, profile.userId))
      .limit(1);

    if (existing.length > 0) return;

    const search = await searchRestaurantsForUser(profile.userId, {});
    const restaurant = search.restaurants[0];
    const dish = restaurant?.dishes[0];
    if (!restaurant || !dish) return;

    const placedAt = new Date(Date.now() - 2 * 60 * 60 * 1000); // 2h ago -> DELIVERED
    const expiresAt = new Date(placedAt.getTime() + 10 * 60 * 1000);
    const total = dish.price;
    const cartHash = computeCartHash(restaurant.id, [
      { dishId: dish.id, quantity: 1, unitPrice: dish.price },
    ]);

    await db.transaction(async (tx) => {
      const [conf] = await tx
        .insert(confirmations)
        .values({
          userId: profile.userId,
          cartVersion: 1,
          cartHash,
          total,
          address: {
            city: profile.city,
            addressText: profile.addressText,
            lat: profile.lat,
            lng: profile.lng,
          },
          expiresAt,
          usedAt: placedAt,
          highValuePromptedAt: null,
          createdAt: placedAt,
        })
        .returning({ id: confirmations.id });

      const [order] = await tx
        .insert(orders)
        .values({
          userId: profile.userId,
          restaurantId: restaurant.id,
          total,
          address: {
            city: profile.city,
            addressText: profile.addressText,
            lat: profile.lat,
            lng: profile.lng,
          },
          etaMinutes: dish.eta_minutes,
          placedAt,
          cancelledAt: null,
          confirmationId: conf.id,
        })
        .returning({ id: orders.id });

      await tx.insert(orderItems).values({
        orderId: order.id,
        dishId: dish.id,
        name: dish.name,
        unitPrice: dish.price,
        quantity: 1,
      });
    });
  } catch (err) {
    console.warn(
      "Could not provision demo usual history:",
      err instanceof Error ? err.message : String(err)
    );
  }
}

export async function loginOrProvisionDemoUser(
  accountKey: "veg-bengaluru" | "jain-mumbai" | "nonveg-chennai"
): Promise<UserProfileView> {
  const spec = DEMO_ACCOUNTS.find((a) => a.key === accountKey);
  if (!spec) {
    throw new DomainError("NOT_FOUND", "Unknown demo account.", 404);
  }

  const db = getDb();
  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, spec.email))
    .limit(1);

  let profile: UserProfileView | null = null;
  if (existing.length > 0) {
    profile = await getUserProfile(existing[0].id);
  }

  if (!profile) {
    profile = await signupUser({
      email: spec.email,
      password: DEMO_PASSWORD,
      diet: spec.diet,
      allergens: spec.allergens,
      budget: spec.budget,
      city: spec.city,
    });
  }

  // Provision 1 guard-safe past DELIVERED order for demo personas only so G2 ("Your Usual?") is visible immediately
  await ensureDemoUsualHistory(profile);

  return profile;
}

export async function updateUserProfile(
  userId: string,
  input: {
    diet: Diet;
    allergens: string[];
    budget: number | null;
    city: City;
    addressText: string;
    lat?: number;
    lng?: number;
  }
): Promise<UserProfileView> {
  const db = getDb();
  const existing = await getUserProfile(userId);
  if (!existing) {
    throw new DomainError("NOT_FOUND", "Profile not found.", 404);
  }

  const center = CITY_CENTERS[input.city];
  const cityChanged = existing.city !== input.city;
  const lat =
    input.lat !== undefined ? input.lat : cityChanged ? center.lat : existing.lat;
  const lng =
    input.lng !== undefined ? input.lng : cityChanged ? center.lng : existing.lng;
  const allergens = normalizeAllergens(input.allergens);

  await db
    .update(profiles)
    .set({
      diet: input.diet,
      allergens,
      budget: input.budget,
      city: input.city,
      addressText: input.addressText,
      lat,
      lng,
      updatedAt: new Date(),
    })
    .where(eq(profiles.userId, userId));

  return {
    userId,
    email: existing.email,
    diet: input.diet,
    allergens,
    budget: input.budget,
    city: input.city,
    addressText: input.addressText,
    lat,
    lng,
  };
}

export async function createEvalUserWithToken(input: {
  diet: Diet;
  allergens: string[];
  city: City;
  budget: number | null;
}): Promise<{ token: string; userId: string; expiresAt: Date }> {
  const db = getDb();
  const center = CITY_CENTERS[input.city];
  const allergens = normalizeAllergens(input.allergens);
  const rawToken = generateRawApiToken();
  const tokenHash = hashApiToken(rawToken);
  const expiresAt = MCP_TOKEN_EXPIRY;

  const userId = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(users)
      .values({ email: null, passwordHash: null })
      .returning({ id: users.id });

    await tx.insert(profiles).values({
      userId: created.id,
      diet: input.diet,
      allergens,
      budget: input.budget,
      city: input.city,
      addressText: center.addressText,
      lat: center.lat,
      lng: center.lng,
    });

    await tx.insert(apiTokens).values({
      tokenHash,
      userId: created.id,
      expiresAt,
    });

    return created.id;
  });

  return { token: rawToken, userId, expiresAt };
}
