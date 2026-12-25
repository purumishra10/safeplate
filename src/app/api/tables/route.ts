import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUserId } from "@/lib/auth/request";
import { errorEnvelope } from "@/lib/domain/errors";
import { searchRestaurantsForUser } from "@/lib/domain/search";
import {
  createTableSession,
  listHostTableSessions,
} from "@/lib/domain/table";
import { handleRouteError, parseJsonBody } from "@/lib/http";

export const dynamic = "force-dynamic";

const createTableSchema = z.object({
  restaurant_id: z.string().trim().min(1, "restaurant_id is required").max(32),
});

export async function GET(req: Request) {
  try {
    const userId = await getAuthenticatedUserId(req);
    if (!userId) {
      return NextResponse.json(
        errorEnvelope("UNAUTHORIZED", "Authentication required"),
        { status: 401 }
      );
    }

    const [tables, searchRes] = await Promise.all([
      listHostTableSessions(userId),
      searchRestaurantsForUser(userId, {}),
    ]);

    return NextResponse.json({
      tables,
      restaurants: searchRes.restaurants,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(req: Request) {
  try {
    const userId = await getAuthenticatedUserId(req);
    if (!userId) {
      return NextResponse.json(
        errorEnvelope("UNAUTHORIZED", "Authentication required"),
        { status: 401 }
      );
    }

    const body = await parseJsonBody(req);
    const input = createTableSchema.parse(body);
    const session = await createTableSession(userId, input.restaurant_id);
    return NextResponse.json({ session }, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
