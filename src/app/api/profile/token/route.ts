import { NextResponse } from "next/server";
import { getSessionUserId } from "@/lib/auth/session";
import { issueApiToken } from "@/lib/auth/tokens";
import { errorEnvelope } from "@/lib/domain/errors";
import { handleRouteError } from "@/lib/http";

export async function POST() {
  try {
    const userId = await getSessionUserId();
    if (!userId) {
      return NextResponse.json(
        errorEnvelope("UNAUTHORIZED", "Authentication required"),
        { status: 401 }
      );
    }
    const { token, expiresAt } = await issueApiToken(userId);
    return NextResponse.json({
      token,
      expiresAt: expiresAt.toISOString(),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
