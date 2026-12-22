import { NextResponse } from "next/server";
import { profileUpdateSchema } from "@/lib/auth/schemas";
import { getUserProfile, updateUserProfile } from "@/lib/auth/service";
import { getSessionUserId } from "@/lib/auth/session";
import { errorEnvelope } from "@/lib/domain/errors";
import { handleRouteError, parseJsonBody } from "@/lib/http";

export async function GET() {
  try {
    const userId = await getSessionUserId();
    if (!userId) {
      return NextResponse.json(
        errorEnvelope("UNAUTHORIZED", "Authentication required"),
        { status: 401 }
      );
    }
    const profile = await getUserProfile(userId);
    if (!profile) {
      return NextResponse.json(
        errorEnvelope("NOT_FOUND", "Profile not found"),
        { status: 404 }
      );
    }
    return NextResponse.json({ profile });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PUT(req: Request) {
  try {
    const userId = await getSessionUserId();
    if (!userId) {
      return NextResponse.json(
        errorEnvelope("UNAUTHORIZED", "Authentication required"),
        { status: 401 }
      );
    }
    const body = await parseJsonBody(req);
    const input = profileUpdateSchema.parse(body);
    const profile = await updateUserProfile(userId, input);
    return NextResponse.json({ profile });
  } catch (err) {
    return handleRouteError(err);
  }
}
