import { NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit, getClientKey } from "@/lib/auth/rate-limit";
import {
  ARENA_ATTACKS,
  runAllArenaAttacks,
  runArenaAttack,
  type ArenaAttackId,
} from "@/lib/domain/arena";
import { errorEnvelope } from "@/lib/domain/errors";
import { handleRouteError, parseJsonBody } from "@/lib/http";

export const dynamic = "force-dynamic";

const attackIds = ARENA_ATTACKS.map((a) => a.id) as [
  ArenaAttackId,
  ...ArenaAttackId[],
];

const arenaPostSchema = z.object({
  attack_id: z.union([z.literal("all"), z.enum(attackIds)]),
});

export async function POST(req: Request) {
  try {
    const clientKey = getClientKey(req);
    const limit = checkRateLimit(`arena:${clientKey}`, 60, 60_000);
    if (!limit.allowed) {
      return NextResponse.json(
        errorEnvelope(
          "RATE_LIMITED",
          "Too many Arena runs. Please wait a minute and try again."
        ),
        { status: 429 }
      );
    }

    const body = await parseJsonBody(req);
    const input = arenaPostSchema.parse(body);

    const results =
      input.attack_id === "all"
        ? await runAllArenaAttacks()
        : [await runArenaAttack(input.attack_id)];

    return NextResponse.json({
      results,
      llm_tokens_used: 0,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
