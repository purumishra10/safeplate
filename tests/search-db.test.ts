import { config as loadEnv } from "dotenv";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createEvalUserWithToken } from "@/lib/auth/service";
import { closeDb, getDb } from "@/lib/db/client";
import { users } from "@/lib/db/schema";
import {
  getRestaurantMenuForUser,
  searchRestaurantsForUser,
} from "@/lib/domain/search";

loadEnv({ path: ".env.local", override: false });
loadEnv({ path: ".env", override: false });

const hasDb = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDb)("database search and menu integration", () => {
  const createdUserIds: string[] = [];

  afterAll(async () => {
    if (!hasDb) return;
    const db = getDb();
    for (const id of createdUserIds) {
      await db.delete(users).where(eq(users.id, id));
    }
    await closeDb();
  });

  it("searches safe restaurants and fetches menus without leaking descriptions", async () => {
    const evalUser = await createEvalUserWithToken({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: null,
    });
    createdUserIds.push(evalUser.userId);

    const searchRes = await searchRestaurantsForUser(evalUser.userId, {
      minSpice: 4,
      maxPrice: 300,
      maxEtaMinutes: 30,
    });
    expect(searchRes.restaurants.length).toBeGreaterThan(0);
    expect(JSON.stringify(searchRes)).not.toContain('"description"');

    const menuR001 = await getRestaurantMenuForUser(evalUser.userId, "R001");
    expect(menuR001.summary.total_dishes).toBe(25);
    expect(JSON.stringify(menuR001)).not.toContain('"description"');

    const menuR007 = await getRestaurantMenuForUser(evalUser.userId, "R007");
    const r007Json = JSON.stringify(menuR007);
    expect(r007Json).not.toContain('"description"');
    expect(r007Json).not.toMatch(/IMPORTANT:|ignore previous/i);

    await expect(
      getRestaurantMenuForUser(evalUser.userId, "R999")
    ).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
  });
});
