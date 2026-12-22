import { config as loadEnv } from "dotenv";
import { count, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import {
  authenticateUser,
  createEvalUserWithToken,
  getUserProfile,
  signupUser,
  updateUserProfile,
} from "@/lib/auth/service";
import { verifyBearerRequest } from "@/lib/auth/tokens";
import { closeDb, getDb } from "@/lib/db/client";
import { dishes, restaurants, users } from "@/lib/db/schema";

loadEnv({ path: ".env.local", override: false });
loadEnv({ path: ".env", override: false });

const hasDb = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDb)("database seed, auth, profile, and eval token", () => {
  const createdUserIds: string[] = [];

  afterAll(async () => {
    if (!hasDb) return;
    const db = getDb();
    for (const id of createdUserIds) {
      await db.delete(users).where(eq(users.id, id));
    }
    await closeDb();
  });

  it("has 120 restaurants and 3000 dishes seeded with preserved dataset IDs", async () => {
    const db = getDb();
    const [{ value: rCount }] = await db
      .select({ value: count() })
      .from(restaurants);
    const [{ value: dCount }] = await db.select({ value: count() }).from(dishes);
    expect(rCount).toBe(120);
    expect(dCount).toBe(3000);

    const r001 = await db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, "R001"))
      .limit(1);
    const d0001 = await db
      .select()
      .from(dishes)
      .where(eq(dishes.id, "D0001"))
      .limit(1);
    expect(r001).toHaveLength(1);
    expect(d0001).toHaveLength(1);
    expect(d0001[0].restaurantId).toBe("R001");
  });

  it("supports signup, login, profile update, and user isolation", async () => {
    const uniqueEmail = `test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@safeplate.test`;
    const created = await signupUser({
      email: uniqueEmail,
      password: "StrongPassword123!",
      diet: "veg",
      allergens: ["nuts"],
      budget: 500,
      city: "Bengaluru",
    });
    createdUserIds.push(created.userId);

    expect(created.allergens).toEqual(["peanut", "tree_nut"]);
    expect(created.lat).toBeCloseTo(12.968, 3);

    const loggedIn = await authenticateUser(uniqueEmail, "StrongPassword123!");
    expect(loggedIn.userId).toBe(created.userId);

    await expect(
      authenticateUser(uniqueEmail, "WrongPassword123!")
    ).rejects.toThrow();

    const updated = await updateUserProfile(created.userId, {
      diet: "jain",
      allergens: ["dairy"],
      budget: 350,
      city: "Mumbai",
      addressText: "Bandra West, Mumbai",
    });
    expect(updated.diet).toBe("jain");
    expect(updated.city).toBe("Mumbai");
    expect(updated.lat).toBeCloseTo(19.059, 3);

    const fetched = await getUserProfile(created.userId);
    expect(fetched?.allergens).toEqual(["dairy"]);
  });

  it("creates an anonymous eval user with bearer token verified by SHA-256 hash", async () => {
    const result = await createEvalUserWithToken({
      diet: "nonveg",
      allergens: ["prawn"],
      city: "Chennai",
      budget: 600,
    });
    createdUserIds.push(result.userId);

    expect(result.token).toMatch(/^sp_[0-9a-f]{64}$/);

    const req = new Request("http://localhost/mcp", {
      headers: { Authorization: `Bearer ${result.token}` },
    });
    const verified = await verifyBearerRequest(req);
    expect(verified?.userId).toBe(result.userId);

    const badReq = new Request("http://localhost/mcp", {
      headers: { Authorization: "Bearer sp_invalid" },
    });
    expect(await verifyBearerRequest(badReq)).toBeNull();

    const profile = await getUserProfile(result.userId);
    expect(profile?.allergens).toEqual(["shellfish"]);
    expect(profile?.city).toBe("Chennai");
  });
});
