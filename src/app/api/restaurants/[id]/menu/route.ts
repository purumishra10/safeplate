import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth/request";
import { errorEnvelope } from "@/lib/domain/errors";
import { getRestaurantMenuForUser } from "@/lib/domain/search";
import { handleRouteError } from "@/lib/http";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const userId = await getAuthenticatedUserId(req);
    if (!userId) {
      return NextResponse.json(
        errorEnvelope("UNAUTHORIZED", "Authentication required"),
        { status: 401 }
      );
    }

    const { id } = await context.params;
    const restaurantId = id.trim();
    if (!restaurantId) {
      return NextResponse.json(
        errorEnvelope("VALIDATION", "Restaurant ID is required"),
        { status: 400 }
      );
    }

    const result = await getRestaurantMenuForUser(userId, restaurantId);
    return NextResponse.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
