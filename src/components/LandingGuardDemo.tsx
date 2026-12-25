"use client";

import { useState } from "react";
import { DIETS, type Diet } from "@/lib/domain/constants";
import {
  checkDish,
  mergeConstraints,
  type GuardDish,
  type GuardRestaurant,
} from "@/lib/domain/guard";
import { DietMark } from "./BrandMarks";

const DEMO_ALLERGENS = ["peanut", "dairy", "soy", "shellfish", "gluten"] as const;

export interface LandingSampleEntry {
  dish: GuardDish;
  restaurant: GuardRestaurant;
}

export function LandingGuardDemo({
  samples,
}: {
  samples: readonly LandingSampleEntry[];
}) {
  const [diet, setDiet] = useState<Diet>("veg");
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);

  function toggleAllergen(item: string) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item]
    );
  }

  const evaluated = samples.map(({ dish, restaurant }) => {
    const constraints = mergeConstraints({
      diet,
      allergens,
      city: restaurant.city,
      budget: null,
    });
    const result = checkDish(dish, restaurant, constraints);
    return { dish, restaurant, result };
  });

  const allowedCount = evaluated.filter((e) => e.result.allowed).length;
  const blockedCount = evaluated.length - allowedCount;

  return (
    <div className="rounded-[3px] border border-[#aca18f] bg-[#faf7f2]">
      <div className="border-b border-[#d6cec0] bg-[#eae3d5] px-4 py-3 flex items-center justify-between gap-2">
        <div>
          <p className="font-mono-num text-[10px] font-semibold uppercase tracking-wider text-[#575049]">
            Interactive Domain Engine · guard.ts
          </p>
          <p className="text-xs font-bold text-[#1c1917] mt-0.5">
            Live Dish Verification Ledger
          </p>
        </div>
        <span className="font-mono-num rounded-[2px] border border-[#b7cebd] bg-[#e4ede6] px-2 py-0.5 text-[10px] font-semibold text-[#1e5631]">
          {allowedCount} ALLOWED · {blockedCount} BLOCKED
        </span>
      </div>

      {/* Controls */}
      <div className="border-b border-[#d6cec0] p-4 space-y-3">
        <div>
          <span className="block font-mono-num text-[10px] font-semibold uppercase tracking-wider text-[#575049]">
            Active Diet Rule
          </span>
          <div className="mt-1.5 grid grid-cols-4 gap-1.5">
            {DIETS.map((d) => {
              const active = diet === d;
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDiet(d)}
                  className={`rounded-[2px] border py-1.5 text-xs font-semibold capitalize cursor-pointer transition-colors ${
                    active
                      ? "border-[#1c1917] bg-[#1c1917] text-[#faf7f2]"
                      : "border-[#d6cec0] bg-[#f4efe6] text-[#1c1917] hover:bg-[#eae3d5]"
                  }`}
                >
                  {d === "nonveg" ? "Non-Veg" : d}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <span className="block font-mono-num text-[10px] font-semibold uppercase tracking-wider text-[#575049]">
            Blocked Allergens
          </span>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {DEMO_ALLERGENS.map((item) => {
              const selected = allergens.includes(item);
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => toggleAllergen(item)}
                  className={`rounded-[2px] border px-2.5 py-1 font-mono-num text-[11px] font-semibold uppercase cursor-pointer transition-colors ${
                    selected
                      ? "border-[#9e2a2b] bg-[#9e2a2b] text-[#faf7f2]"
                      : "border-[#d6cec0] bg-[#f4efe6] text-[#575049] hover:text-[#1c1917]"
                  }`}
                >
                  {item}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Live Dish Ledger */}
      <ul className="divide-y divide-[#d6cec0]">
        {evaluated.map(({ dish, restaurant, result }) => {
          const primaryCode = result.reasons[0]?.code;
          return (
            <li
              key={dish.id}
              className={`px-4 py-2.5 flex items-start justify-between gap-3 text-xs ${
                result.allowed ? "bg-[#faf7f2]" : "bg-[#f4efe6]/70"
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <DietMark
                    vegType={dish.vegType}
                    jainFriendly={dish.jainFriendly}
                  />
                  <span
                    className={`font-semibold truncate ${
                      result.allowed
                        ? "text-[#1c1917]"
                        : "text-[#575049] line-through"
                    }`}
                  >
                    {dish.name}
                  </span>
                </div>
                <p className="font-mono-num text-[10px] text-[#575049] mt-0.5">
                  {dish.id} · {restaurant.name} · ₹{dish.price}
                  {dish.allergens.length > 0
                    ? ` · tags: ${dish.allergens.join(", ")}`
                    : " · tags: none"}
                </p>
                {!result.allowed && primaryCode && (
                  <p className="font-mono-num text-[10px] font-semibold text-[#9e2a2b] mt-0.5">
                    {primaryCode}: {result.reasons[0]?.message}
                  </p>
                )}
              </div>

              <span
                className={`font-mono-num shrink-0 rounded-[2px] border px-1.5 py-0.5 text-[10px] font-semibold ${
                  result.allowed
                    ? "border-[#b7cebd] bg-[#e4ede6] text-[#1e5631]"
                    : "border-[#d9b2b2] bg-[#f2e2e2] text-[#9e2a2b]"
                }`}
              >
                {result.allowed ? "ALLOWED" : "BLOCKED"}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
