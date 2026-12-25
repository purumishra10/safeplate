import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth/request";
import { normalizeDiet } from "@/lib/domain/constants";
import { getTableSessionByCode } from "@/lib/domain/table";
import { handleRouteError } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const { code } = await context.params;
    const viewerUserId = await getAuthenticatedUserId(req).catch(() => null);
    const url = new URL(req.url);
    const dietParam = url.searchParams.get("diet");
    const allergensParam = url.searchParams.get("allergens");

    const parsedDiet = dietParam ? normalizeDiet(dietParam) ?? undefined : undefined;
    const parsedAllergens =
      allergensParam !== null
        ? allergensParam
            .split(",")
            .map((a) => a.trim())
            .filter(Boolean)
        : undefined;

    const session = await getTableSessionByCode(
      code,
      viewerUserId,
      parsedDiet !== undefined || parsedAllergens !== undefined
        ? { diet: parsedDiet, allergens: parsedAllergens }
        : undefined
    );

    return NextResponse.json({ session });
  } catch (err) {
    return handleRouteError(err);
  }
}
