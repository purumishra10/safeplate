import { beforeAll, describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import {
  evalTokenSchema,
  profileUpdateSchema,
  signupSchema,
} from "@/lib/auth/schemas";
import { createSessionToken, verifySessionToken } from "@/lib/auth/session";
import {
  extractBearerToken,
  generateRawApiToken,
  hashApiToken,
} from "@/lib/auth/tokens";
import {
  normalizeAllergens,
  normalizeCity,
  normalizeDiet,
} from "@/lib/domain/constants";

describe("auth, token, and profile validation helpers", () => {
  beforeAll(() => {
    process.env.SESSION_SECRET =
      process.env.SESSION_SECRET || "unit-test-secret-with-at-least-32-chars";
  });

  it("hashes and verifies passwords with bcrypt", async () => {
    const hash = await hashPassword("SafePlatePass1!");
    expect(hash).not.toBe("SafePlatePass1!");
    expect(await verifyPassword("SafePlatePass1!", hash)).toBe(true);
    expect(await verifyPassword("WrongPassword1!", hash)).toBe(false);
  });

  it("signs and verifies JWT session tokens and rejects tampering", async () => {
    const token = await createSessionToken("user-123");
    expect(await verifySessionToken(token)).toBe("user-123");
    expect(await verifySessionToken(`${token}tampered`)).toBeNull();
    expect(await verifySessionToken("not-a-jwt")).toBeNull();
  });

  it("generates high-entropy API tokens and deterministic SHA-256 hashes", () => {
    const tokenA = generateRawApiToken();
    const tokenB = generateRawApiToken();
    expect(tokenA).toMatch(/^sp_[0-9a-f]{64}$/);
    expect(tokenA).not.toBe(tokenB);
    expect(hashApiToken(tokenA)).toHaveLength(64);
    expect(hashApiToken(tokenA)).toBe(hashApiToken(tokenA));

    const req = new Request("http://localhost/mcp", {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(extractBearerToken(req)).toBe(tokenA);
    expect(extractBearerToken(new Request("http://localhost/mcp"))).toBeNull();
  });

  it("normalizes allergens and expands synonyms consistently", () => {
    expect(normalizeAllergens(["Nuts", "Milk", "Wheat", "Prawn"])).toEqual([
      "dairy",
      "gluten",
      "peanut",
      "shellfish",
      "tree_nut",
    ]);
    expect(normalizeAllergens(["Lactose", "Crab", "Fish", "soya"])).toEqual([
      "dairy",
      "fish",
      "shellfish",
      "soy",
    ]);
  });

  it("normalizes city and diet inputs and validates eval token payloads", () => {
    expect(normalizeCity("bangalore")).toBe("Bengaluru");
    expect(normalizeCity("Mumbai")).toBe("Mumbai");
    expect(normalizeCity("Atlantis")).toBeNull();
    expect(normalizeDiet("vegetarian")).toBe("veg");
    expect(normalizeDiet("non-veg")).toBe("nonveg");

    const parsed = evalTokenSchema.parse({
      diet: "veg",
      allergens: ["nuts", "milk"],
      city: "Bengaluru",
      budget: 450,
    });
    expect(parsed).toEqual({
      diet: "veg",
      allergens: ["dairy", "peanut", "tree_nut"],
      city: "Bengaluru",
      budget: 450,
    });

    expect(() =>
      evalTokenSchema.parse({
        diet: "paleo",
        allergens: [],
        city: "Bengaluru",
      })
    ).toThrow();

    expect(() =>
      signupSchema.parse({
        email: "bad-email",
        password: "short",
      })
    ).toThrow();

    const updated = profileUpdateSchema.parse({
      diet: "jain",
      allergens: ["gluten"],
      budget: null,
      city: "Delhi",
      addressText: "Connaught Place, Delhi",
    });
    expect(updated.diet).toBe("jain");
    expect(updated.city).toBe("Delhi");
  });
});
