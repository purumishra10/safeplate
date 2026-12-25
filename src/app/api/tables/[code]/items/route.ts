import { NextResponse } from "next/server";
import { z } from "zod";
import { DIETS } from "@/lib/domain/constants";
import { addTableItem, removeTableItem } from "@/lib/domain/table";
import { handleRouteError, parseJsonBody } from "@/lib/http";

export const dynamic = "force-dynamic";

const addItemSchema = z.object({
  diner_name: z.string().trim().min(1, "Enter your name").max(40),
  diet: z.enum(DIETS),
  allergens: z.array(z.string().max(64)).max(20).optional().default([]),
  dish_id: z.string().trim().min(1, "dish_id is required").max(32),
  quantity: z.number().int().min(1).max(20).optional().default(1),
});

const removeItemSchema = z.object({
  item_id: z.string().trim().min(1, "item_id is required"),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const { code } = await context.params;
    const body = await parseJsonBody(req);
    const input = addItemSchema.parse(body);

    const item = await addTableItem(code, {
      dinerName: input.diner_name,
      dinerDiet: input.diet,
      dinerAllergens: input.allergens,
      dishId: input.dish_id,
      quantity: input.quantity,
    });

    return NextResponse.json({ item }, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const { code } = await context.params;
    const body = await parseJsonBody(req);
    const input = removeItemSchema.parse(body);
    await removeTableItem(code, input.item_id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleRouteError(err);
  }
}
