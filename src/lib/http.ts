import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { DomainError, errorEnvelope } from "@/lib/domain/errors";

export function handleRouteError(err: unknown): NextResponse {
  if (err instanceof DomainError) {
    return NextResponse.json(err.toEnvelope(), { status: err.status });
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      errorEnvelope(
        "VALIDATION",
        err.issues[0]?.message || "Invalid request payload",
        err.issues
      ),
      { status: 400 }
    );
  }
  console.error("Unhandled API error:", err);
  return NextResponse.json(
    errorEnvelope("VALIDATION", "Unexpected server error"),
    { status: 500 }
  );
}

export async function parseJsonBody(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new DomainError("VALIDATION", "Request body must be valid JSON", 400);
  }
}
