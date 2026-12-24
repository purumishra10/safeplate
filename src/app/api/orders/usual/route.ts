import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth/request";
import { errorEnvelope } from "@/lib/domain/errors";
import {
  getUsualOrderForUser,
  previewUsualOrderForUser,
} from "@/lib/domain/usual";
import { handleRouteError } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const userId = await getAuthenticatedUserId(req);
    if (!userId) {
      return NextResponse.json(
        errorEnvelope("UNAUTHORIZED", "Authentication required"),
        { status: 401 }
      );
    }

    const usual = await getUsualOrderForUser(userId);
    return NextResponse.json({ usual });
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

    const result = await previewUsualOrderForUser(userId);
    return NextResponse.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
