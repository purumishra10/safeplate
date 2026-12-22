import { NextResponse } from "next/server";
import { demoLoginSchema } from "@/lib/auth/schemas";
import { loginOrProvisionDemoUser } from "@/lib/auth/service";
import { setSessionCookie } from "@/lib/auth/session";
import { handleRouteError, parseJsonBody } from "@/lib/http";

export async function POST(req: Request) {
  try {
    const body = await parseJsonBody(req);
    const input = demoLoginSchema.parse(body);
    const profile = await loginOrProvisionDemoUser(input.account);
    await setSessionCookie(profile.userId);
    return NextResponse.json({ profile });
  } catch (err) {
    return handleRouteError(err);
  }
}
