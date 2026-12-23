import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUserId } from "@/lib/auth/request";
import { clearCart, getCart, mutateCart } from "@/lib/domain/cart";
import { errorEnvelope } from "@/lib/domain/errors";
import { handleRouteError, parseJsonBody } from "@/lib/http";

const addCartSchema = z.object({
  dish_id: z.string().trim().min(1, "dish_id is required").max(32),
  quantity: z.number().int().min(1).max(20).optional().default(1),
  mode: z.enum(["add", "set"]).optional().default("add"),
  replace_cart: z.boolean().optional(),
  exclude_allergens: z.array(z.string().max(64)).max(20).optional(),
});

const patchCartSchema = z.object({
  dish_id: z.string().trim().min(1, "dish_id is required").max(32),
  quantity: z.number().int().min(0).max(20),
  mode: z.enum(["add", "set"]).optional().default("set"),
  replace_cart: z.boolean().optional(),
  exclude_allergens: z.array(z.string().max(64)).max(20).optional(),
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
    const cart = await getCart(userId);
    return NextResponse.json(cart);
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
    const input = addCartSchema.parse(body);
    const cart = await mutateCart(userId, {
      dishId: input.dish_id,
      quantity: input.quantity,
      mode: input.mode,
      replaceCart: input.replace_cart,
      excludeAllergens: input.exclude_allergens,
    });
    return NextResponse.json(cart);
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const userId = await getAuthenticatedUserId(req);
    if (!userId) {
      return NextResponse.json(
        errorEnvelope("UNAUTHORIZED", "Authentication required"),
        { status: 401 }
      );
    }
    const body = await parseJsonBody(req);
    const input = patchCartSchema.parse(body);
    const cart = await mutateCart(userId, {
      dishId: input.dish_id,
      quantity: input.quantity,
      mode: input.mode,
      replaceCart: input.replace_cart,
      excludeAllergens: input.exclude_allergens,
    });
    return NextResponse.json(cart);
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(req: Request) {
  try {
    const userId = await getAuthenticatedUserId(req);
    if (!userId) {
      return NextResponse.json(
        errorEnvelope("UNAUTHORIZED", "Authentication required"),
        { status: 401 }
      );
    }
    const cart = await clearCart(userId);
    return NextResponse.json(cart);
  } catch (err) {
    return handleRouteError(err);
  }
}
