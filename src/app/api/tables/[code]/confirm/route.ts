import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUserId } from "@/lib/auth/request";
import { errorEnvelope } from "@/lib/domain/errors";
import { confirmTableSession } from "@/lib/domain/table";
import { handleRouteError, parseJsonBody } from "@/lib/http";

export const dynamic = "force-dynamic";

const confirmSchema = z.object({
  confirm_high_value: z.boolean().optional(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ code: string }> }
) {
  try {
    const userId = await getAuthenticatedUserId(req);
    if (!userId) {
      return NextResponse.json(
        errorEnvelope(
          "UNAUTHORIZED",
          "Only the signed-in table host can confirm and place the group order."
        ),
        { status: 401 }
      );
    }

    const { code } = await context.params;
    const body = await parseJsonBody(req).catch(() => ({}));
    const input = confirmSchema.parse(body);

    const order = await confirmTableSession(code, userId, {
      confirmHighValue: input.confirm_high_value,
    });
    return NextResponse.json(order, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
