import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUserId } from "@/lib/auth/request";
import { previewOrder } from "@/lib/domain/confirm";
import { DomainError, errorEnvelope } from "@/lib/domain/errors";
import { handleRouteError } from "@/lib/http";

const previewSchema = z.object({
  max_total: z.number().int().min(1).max(1000000).optional(),
  exclude_allergens: z.array(z.string().max(64)).max(20).optional(),
});

export async function POST(req: Request) {
  try {
    const userId = await getAuthenticatedUserId(req);
    if (!userId) {
      return NextResponse.json(
        errorEnvelope("UNAUTHORIZED", "Authentication required"),
        { status: 401 }
      );
    }

    const rawText = await req.text();
    let parsedBody: unknown = {};
    if (rawText.trim().length > 0) {
      try {
        parsedBody = JSON.parse(rawText);
      } catch {
        throw new DomainError(
          "VALIDATION",
          "Request body must be valid JSON",
          400
        );
      }
    }

    const input = previewSchema.parse(parsedBody);
    const preview = await previewOrder(userId, {
      maxTotal: input.max_total,
      excludeAllergens: input.exclude_allergens,
    });
    return NextResponse.json(preview);
  } catch (err) {
    return handleRouteError(err);
  }
}
