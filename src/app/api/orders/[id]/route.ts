import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth/request";
import { errorEnvelope } from "@/lib/domain/errors";
import { getOrderForUser } from "@/lib/domain/orders";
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
    const order = await getOrderForUser(userId, id);
    return NextResponse.json(order);
  } catch (err) {
    return handleRouteError(err);
  }
}
