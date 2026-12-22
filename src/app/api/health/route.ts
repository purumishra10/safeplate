import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({
    status: "ok",
    service: "safeplate-twiggy-genie",
    timestamp: new Date().toISOString(),
  });
}
