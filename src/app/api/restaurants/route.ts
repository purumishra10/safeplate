import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUserId } from "@/lib/auth/request";
import { normalizeDiet, type Diet } from "@/lib/domain/constants";
import { errorEnvelope } from "@/lib/domain/errors";
import { searchRestaurantsForUser } from "@/lib/domain/search";
import { handleRouteError } from "@/lib/http";

const optionalBoolean = z
  .enum(["true", "false", "1", "0"])
  .optional()
  .transform((val) => {
    if (val === undefined) return undefined;
    return val === "true" || val === "1";
  });

const optionalInt = (min: number, max: number) =>
  z
    .string()
    .trim()
    .optional()
    .transform((val, ctx) => {
      if (val === undefined || val === "") return undefined;
      const num = Number(val);
      if (!Number.isInteger(num) || num < min || num > max) {
        ctx.addIssue({
          code: "custom",
          message: `Must be an integer between ${min} and ${max}`,
        });
        return z.NEVER;
      }
      return num;
    });

const optionalNumber = (min: number, max: number) =>
  z
    .string()
    .trim()
    .optional()
    .transform((val, ctx) => {
      if (val === undefined || val === "") return undefined;
      const num = Number(val);
      if (!Number.isFinite(num) || num < min || num > max) {
        ctx.addIssue({
          code: "custom",
          message: `Must be a number between ${min} and ${max}`,
        });
        return z.NEVER;
      }
      return num;
    });

const searchParamsSchema = z.object({
  query: z.string().trim().max(120).optional(),
  cuisine: z.string().trim().max(60).optional(),
  veg_only: optionalBoolean,
  diet: z
    .string()
    .trim()
    .optional()
    .transform((val, ctx): Diet | undefined => {
      if (val === undefined || val === "") return undefined;
      const normalized = normalizeDiet(val);
      if (!normalized) {
        ctx.addIssue({
          code: "custom",
          message: "Diet must be one of: veg, jain, eggetarian, nonveg",
        });
        return z.NEVER;
      }
      return normalized;
    }),
  max_price: optionalInt(1, 100000),
  min_rating: optionalNumber(0, 5),
  max_eta_minutes: optionalInt(1, 300),
  min_spice: optionalInt(1, 5),
  max_spice: optionalInt(1, 5),
});

function parseExcludeAllergens(params: URLSearchParams): string[] | undefined {
  const values = params.getAll("exclude_allergens");
  if (values.length === 0) return undefined;
  const list = values
    .flatMap((v) => v.split(","))
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s.length <= 64);
  return list.length > 0 ? list.slice(0, 20) : undefined;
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

    const url = new URL(req.url);
    const sp = url.searchParams;
    const parsed = searchParamsSchema.parse({
      query: sp.get("query") ?? undefined,
      cuisine: sp.get("cuisine") ?? undefined,
      veg_only: sp.get("veg_only") ?? undefined,
      diet: sp.get("diet") ?? undefined,
      max_price: sp.get("max_price") ?? undefined,
      min_rating: sp.get("min_rating") ?? undefined,
      max_eta_minutes: sp.get("max_eta_minutes") ?? undefined,
      min_spice: sp.get("min_spice") ?? undefined,
      max_spice: sp.get("max_spice") ?? undefined,
    });

    const result = await searchRestaurantsForUser(userId, {
      query: parsed.query,
      cuisine: parsed.cuisine,
      vegOnly: parsed.veg_only,
      diet: parsed.diet,
      maxPrice: parsed.max_price,
      minRating: parsed.min_rating,
      maxEtaMinutes: parsed.max_eta_minutes,
      minSpice: parsed.min_spice,
      maxSpice: parsed.max_spice,
      excludeAllergens: parseExcludeAllergens(sp),
    });

    return NextResponse.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
