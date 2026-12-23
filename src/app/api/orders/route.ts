import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUserId } from "@/lib/auth/request";
import { errorEnvelope } from "@/lib/domain/errors";
import { listOrdersForUser, placeOrder } from "@/lib/domain/orders";
import { handleRouteError, parseJsonBody } from "@/lib/http";

const placeOrderSchema = z.object({
  confirmation_id: z.string().trim().min(1, "confirmation_id is required"),
  confirm_high_value: z.boolean().optional(),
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
    const orders = await listOrdersForUser(userId);
    return NextResponse.json({ orders });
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
    const input = placeOrderSchema.parse(body);
    const order = await placeOrder(userId, {
      confirmationId: input.confirmation_id,
      confirmHighValue: input.confirm_high_value,
    });
    return NextResponse.json(order, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
