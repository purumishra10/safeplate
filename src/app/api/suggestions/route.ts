import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth/request";
import { getUserProfile } from "@/lib/auth/service";
import { errorEnvelope } from "@/lib/domain/errors";
import {
  searchRestaurantsForUser,
  type SearchFilters,
} from "@/lib/domain/search";
import { handleRouteError } from "@/lib/http";

export const dynamic = "force-dynamic";

const IST_OFFSET_MS = 330 * 60 * 1000;

interface WeatherSummary {
  available: boolean;
  label: string | null;
  temp_c: number | null;
  is_rainy: boolean;
  is_hot: boolean;
  is_cool: boolean;
}

interface SuggestionChip {
  label: string;
  prompt: string;
  dish_name: string;
  restaurant_name: string;
  price: number;
  eta_minutes: number;
}

function getIstMealPeriod(now: Date = new Date()): string {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const hour = ist.getUTCHours();
  if (hour >= 5 && hour < 11) return "Breakfast";
  if (hour >= 11 && hour < 16) return "Lunch";
  if (hour >= 16 && hour < 20) return "Evening Snack";
  return "Dinner";
}

function describeWeatherCode(code: number): { label: string; rainy: boolean } {
  if (code === 0) return { label: "Clear", rainy: false };
  if (code >= 1 && code <= 3) return { label: "Partly Cloudy", rainy: false };
  if (code === 45 || code === 48) return { label: "Hazy", rainy: false };
  if (
    (code >= 51 && code <= 67) ||
    (code >= 80 && code <= 82) ||
    (code >= 95 && code <= 99)
  ) {
    return { label: "Rainy", rainy: true };
  }
  return { label: "Pleasant", rainy: false };
}

async function fetchWeather(lat: number, lng: number): Promise<WeatherSummary> {
  const fallback: WeatherSummary = {
    available: false,
    label: null,
    temp_c: null,
    is_rainy: false,
    is_hot: false,
    is_cool: false,
  };

  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(
      lat.toFixed(3)
    )}&longitude=${encodeURIComponent(
      lng.toFixed(3)
    )}&current=temperature_2m,precipitation,weather_code`;

    const res = await fetch(url, {
      signal: AbortSignal.timeout(2500),
      next: { revalidate: 600 },
    });
    if (!res.ok) return fallback;

    const data = (await res.json()) as {
      current?: {
        temperature_2m?: number;
        precipitation?: number;
        weather_code?: number;
      };
    };

    const temp = data.current?.temperature_2m;
    const precip = data.current?.precipitation ?? 0;
    const code = data.current?.weather_code ?? -1;

    if (typeof temp !== "number") return fallback;

    const mapped = describeWeatherCode(code);
    const isRainy = mapped.rainy || precip > 0.2;
    return {
      available: true,
      label: isRainy ? "Rainy" : mapped.label,
      temp_c: Math.round(temp),
      is_rainy: isRainy,
      is_hot: temp >= 31,
      is_cool: temp <= 20,
    };
  } catch {
    return fallback;
  }
}

function buildContextFilters(
  mealPeriod: string,
  weather: WeatherSummary
): SearchFilters {
  if (weather.is_rainy || weather.is_cool) {
    return { minSpice: 4 };
  }
  if (weather.is_hot) {
    return { maxSpice: 2 };
  }
  if (mealPeriod === "Breakfast") {
    return { cuisine: "South Indian", maxSpice: 3 };
  }
  if (mealPeriod === "Evening Snack") {
    return { cuisine: "Street Food" };
  }
  if (mealPeriod === "Lunch") {
    return { maxEtaMinutes: 45 };
  }
  return {};
}

export async function GET(req: Request) {
  try {
    const userId = await getAuthenticatedUserId(req);
    if (!userId) {
      return NextResponse.json(
        errorEnvelope("UNAUTHORIZED", "Authentication required"),
        { status: 401 }
      );
    }

    const profile = await getUserProfile(userId);
    if (!profile) {
      return NextResponse.json(
        errorEnvelope("NOT_FOUND", "Profile not found"),
        { status: 404 }
      );
    }

    const mealPeriod = getIstMealPeriod();
    const weather = await fetchWeather(profile.lat, profile.lng);
    const contextFilters = buildContextFilters(mealPeriod, weather);

    // Every dish returned here is strictly pre-filtered through checkDish via searchRestaurantsForUser
    let searchRes = await searchRestaurantsForUser(userId, contextFilters);
    if (searchRes.restaurants.length === 0) {
      searchRes = await searchRestaurantsForUser(userId, {});
    }

    const chips: SuggestionChip[] = [];
    const seenNames = new Set<string>();

    for (const r of searchRes.restaurants) {
      for (const d of r.dishes) {
        const key = d.name.trim().toLowerCase();
        if (seenNames.has(key)) continue;
        seenNames.add(key);

        chips.push({
          label: `${d.name} · ₹${d.price}`,
          prompt: `order ${d.name} from ${r.name}`,
          dish_name: d.name,
          restaurant_name: r.name,
          price: d.price,
          eta_minutes: d.eta_minutes,
        });
        if (chips.length >= 3) break;
      }
      if (chips.length >= 3) break;
    }

    return NextResponse.json({
      meal_period: mealPeriod,
      city: profile.city,
      weather: {
        available: weather.available,
        label: weather.label,
        temp_c: weather.temp_c,
      },
      chips,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
