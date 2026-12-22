import { NextResponse } from "next/server";
import { signupSchema } from "@/lib/auth/schemas";
import { signupUser } from "@/lib/auth/service";
import { setSessionCookie } from "@/lib/auth/session";
import { handleRouteError, parseJsonBody } from "@/lib/http";

export async function POST(req: Request) {
  try {
    const body = await parseJsonBody(req);
    const input = signupSchema.parse(body);
    const profile = await signupUser(input);
    await setSessionCookie(profile.userId);
    return NextResponse.json({ profile }, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
