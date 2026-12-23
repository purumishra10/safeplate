import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth/request";
import { errorEnvelope } from "@/lib/domain/errors";
import { getOrderForUser } from "@/lib/domain/orders";
import { handleRouteError } from "@/lib/http";

export const dynamic = "force-dynamic";

const POLL_INTERVAL_MS = 2000;
const KEEPALIVE_INTERVAL_MS = 10_000;
// Close cleanly before Vercel serverless function timeout; EventSource reconnects via retry: 2000.
const MAX_STREAM_DURATION_MS = 40_000;

function isTerminal(status: string): boolean {
  return status === "DELIVERED" || status === "CANCELLED";
}

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const userId = await getAuthenticatedUserId(req);
    if (!userId) {
      return NextResponse.json(
        errorEnvelope("UNAUTHORIZED", "Authentication required"),
        { status: 401 }
      );
    }

    const { id } = await context.params;
    const initialOrder = await getOrderForUser(userId, id);
    const encoder = new TextEncoder();

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        let lastStatus = initialOrder.status;
        let lastSendAt = Date.now();
        const startedAt = Date.now();
        let interval: ReturnType<typeof setInterval> | null = null;
        let polling = false;

        const safeEnqueue = (chunk: string) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            cleanup();
          }
        };

        const cleanup = () => {
          if (closed) return;
          closed = true;
          if (interval !== null) {
            clearInterval(interval);
            interval = null;
          }
          req.signal.removeEventListener("abort", cleanup);
          try {
            controller.close();
          } catch {
            // Stream already closed
          }
        };

        req.signal.addEventListener("abort", cleanup, { once: true });

        safeEnqueue("retry: 2000\n\n");
        safeEnqueue(
          `event: status\ndata: ${JSON.stringify(initialOrder)}\n\n`
        );

        if (isTerminal(initialOrder.status)) {
          cleanup();
          return;
        }

        interval = setInterval(async () => {
          if (closed || polling) return;
          if (Date.now() - startedAt >= MAX_STREAM_DURATION_MS) {
            cleanup();
            return;
          }

          polling = true;
          try {
            const current = await getOrderForUser(userId, id);
            if (current.status !== lastStatus) {
              lastStatus = current.status;
              lastSendAt = Date.now();
              safeEnqueue(
                `event: status\ndata: ${JSON.stringify(current)}\n\n`
              );
              if (isTerminal(current.status)) {
                cleanup();
              }
            } else if (Date.now() - lastSendAt >= KEEPALIVE_INTERVAL_MS) {
              lastSendAt = Date.now();
              safeEnqueue(": keepalive\n\n");
            }
          } catch {
            cleanup();
          } finally {
            polling = false;
          }
        }, POLL_INTERVAL_MS);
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
