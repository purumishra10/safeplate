import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUserId } from "@/lib/auth/request";
import { extractBearerToken } from "@/lib/auth/tokens";
import { getConversationStateForUser, runGenieTurn } from "@/lib/agent/genie";
import { getCart } from "@/lib/domain/cart";
import { errorEnvelope } from "@/lib/domain/errors";
import { handleRouteError, parseJsonBody } from "@/lib/http";

export const dynamic = "force-dynamic";

const chatPostSchema = z.object({
  conversation_id: z.string().trim().min(1).optional().nullable(),
  message: z.string().max(1000).optional(),
  action: z.enum(["confirm", "cancel_pending"]).optional(),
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

    if (!input.stream) {
      const result = await runGenieTurn({
        userId,
        bearerToken,
        conversationId: input.conversation_id,
        message: input.message,
        action: input.action,
      });
      return NextResponse.json(result);
    }

    // SSE stream mode for live tool-call trace and reply rendering in Chat UI (M6)
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: string, data: unknown) => {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
          );
        };

        try {
          const result = await runGenieTurn({
            userId,
            bearerToken,
            conversationId: input.conversation_id,
            message: input.message,
            action: input.action,
            onToolCall: (entry) => send("tool_call", entry),
          });

          // Stream reply text in clean chunks for responsive UI typing effect
          const words = result.reply.split(/(\s+)/);
          let chunk = "";
          for (const w of words) {
            chunk += w;
            if (chunk.length >= 16) {
              send("delta", { text: chunk });
              chunk = "";
            }
          }
          if (chunk.length > 0) {
            send("delta", { text: chunk });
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
