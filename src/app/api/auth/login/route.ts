import { NextResponse } from "next/server";
import { loginSchema } from "@/lib/auth/schemas";
import { authenticateUser } from "@/lib/auth/service";
import { setSessionCookie } from "@/lib/auth/session";
import { handleRouteError, parseJsonBody } from "@/lib/http";

export async function POST(req: Request) {
  try {
    const body = await parseJsonBody(req);
    const input = loginSchema.parse(body);
    const profile = await authenticateUser(input.email, input.password);
    await setSessionCookie(profile.userId);
    return NextResponse.json({ profile });
  } catch (err) {
    return handleRouteError(err);
  }
}
