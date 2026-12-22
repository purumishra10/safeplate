import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const DATA_DIR = path.resolve(process.cwd(), "data/twiggy_genie_v1");

describe("Twiggy Genie dataset and project setup", () => {
  it("contains 120 restaurants, 3000 dishes, and 40 intents with required IDs", () => {
    const restaurants = JSON.parse(
      fs.readFileSync(path.join(DATA_DIR, "restaurants.json"), "utf-8")
    ) as Array<{ id: string; city: string }>;
    const dishes = JSON.parse(
      fs.readFileSync(path.join(DATA_DIR, "dishes.json"), "utf-8")
    ) as Array<{ id: string; restaurant_id: string }>;
    const intents = JSON.parse(
      fs.readFileSync(path.join(DATA_DIR, "intents.json"), "utf-8")
    ) as Array<{ id: number }>;

    expect(restaurants).toHaveLength(120);
    expect(dishes).toHaveLength(3000);
    expect(intents).toHaveLength(40);

    expect(restaurants.some((r) => r.id === "R001")).toBe(true);
    expect(dishes.some((d) => d.id === "D0001" && d.restaurant_id === "R001")).toBe(
      true
    );

    const cities = new Set(restaurants.map((r) => r.city));
    expect(cities).toEqual(
      new Set(["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"])
    );
  });
});
