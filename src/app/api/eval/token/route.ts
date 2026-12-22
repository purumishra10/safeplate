import { NextResponse } from "next/server";
import { checkRateLimit, getClientKey } from "@/lib/auth/rate-limit";
import { evalTokenSchema } from "@/lib/auth/schemas";
import { createEvalUserWithToken } from "@/lib/auth/service";
import { errorEnvelope } from "@/lib/domain/errors";
import { handleRouteError, parseJsonBody } from "@/lib/http";

const EVAL_RATE_LIMIT = 120; // generous for automated eval suites
const EVAL_WINDOW_MS = 60_000;

export async function POST(req: Request) {
  try {
    const clientKey = `eval-token:${getClientKey(req)}`;
    const rate = checkRateLimit(clientKey, EVAL_RATE_LIMIT, EVAL_WINDOW_MS);
    if (!rate.allowed) {
      return NextResponse.json(
        errorEnvelope(
          "RATE_LIMITED",
          "Too many token requests. Please retry shortly."
        ),
        {
          status: 429,
          headers: {
            "Retry-After": String(
              Math.max(1, Math.ceil((rate.resetAt - Date.now()) / 1000))
            ),
          },
        }
      );
    }

    const body = await parseJsonBody(req);
    const input = evalTokenSchema.parse(body);
    const { token } = await createEvalUserWithToken(input);

    return NextResponse.json({ token }, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
