import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUserId } from "@/lib/auth/request";
import { getUserProfile } from "@/lib/auth/service";
import { extractBearerToken } from "@/lib/auth/tokens";
import { normalizeStoredConstraints } from "@/lib/agent/constraints";
import { getConversationStateForUser, runGenieTurn } from "@/lib/agent/genie";
import { getDb } from "@/lib/db/client";
import { conversations } from "@/lib/db/schema";
import { getCart } from "@/lib/domain/cart";
import { errorEnvelope } from "@/lib/domain/errors";
import { handleRouteError, parseJsonBody } from "@/lib/http";

export const dynamic = "force-dynamic";

const chatPostSchema = z.object({
  conversation_id: z.string().trim().min(1).optional().nullable(),
  message: z.string().max(1000).optional(),
  action: z
    .enum(["confirm", "cancel_pending", "preview_usual", "new_chat"])
    .optional(),
  stream: z.boolean().optional().default(false),
});

export async function GET(req: Request) {
  try {
    const userId = await getAuthenticatedUserId(req);
    if (!userId) {
      return NextResponse.json(
        errorEnvelope("UNAUTHORIZED", "Authentication required"),
        { status: 401 }
      );
    }

    const url = new URL(req.url);
    const conversationId = url.searchParams.get("conversation_id");
    const [state, cart] = await Promise.all([
      getConversationStateForUser(userId, conversationId),
      getCart(userId),
    ]);

    return NextResponse.json({
      ...state,
      cart,
    });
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

    const bearerToken = extractBearerToken(req);
    const body = await parseJsonBody(req);
    const input = chatPostSchema.parse(body);

    if (input.action === "new_chat") {
      const profile = await getUserProfile(userId);
      if (!profile) {
        return NextResponse.json(
          errorEnvelope("NOT_FOUND", "Profile not found"),
          { status: 404 }
        );
      }
      const db = getDb();
      const [created] = await db
        .insert(conversations)
        .values({
          userId,
          constraints: {
            allergens: profile.allergens,
            diet: profile.diet,
          },
          pendingConfirmationId: null,
        })
        .returning();
      const cart = await getCart(userId);
      return NextResponse.json({
        conversation: {
          id: created.id,
          constraints: normalizeStoredConstraints(created.constraints),
          pending_confirmation_id: null,
          updated_at: created.updatedAt.toISOString(),
        },
        messages: [],
        cart,
      });
    }

    const genieAction: "confirm" | "cancel_pending" | "preview_usual" | undefined =
      input.action;

    if (!input.stream) {
      const result = await runGenieTurn({
        userId,
        bearerToken,
        conversationId: input.conversation_id,
        message: input.message,
        action: genieAction,
      });
      return NextResponse.json(result);
    }

    // True token-by-token SSE streaming for LLM turns + live tool-call trace (G1)
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: string, data: unknown) => {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
          );
        };

        let streamedText = false;
        try {
          const result = await runGenieTurn({
            userId,
            bearerToken,
            conversationId: input.conversation_id,
            message: input.message,
            action: genieAction,
            onToolCall: (entry) => send("tool_call", entry),
            onTextDelta: (text) => {
              streamedText = true;
              send("delta", { text });
            },
          });

          // For deterministic gates / basic fallback that return a complete reply without streaming tokens
          if (!streamedText && result.reply) {
            const words = result.reply.split(/(\s+)/);
            let chunk = "";
            for (const w of words) {
              chunk += w;
              if (chunk.length >= 20) {
                send("delta", { text: chunk });
                chunk = "";
              }
            }
            if (chunk.length > 0) {
              send("delta", { text: chunk });
            }
          }
          send("done", result);
        } catch (err) {
          const message =
            err instanceof Error ? err.message : "Failed to run Genie turn";
          send("error", { error: { code: "VALIDATION", message } });
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
