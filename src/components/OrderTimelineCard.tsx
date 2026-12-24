"use client";

import { useEffect, useState } from "react";
import type { OrderView } from "@/lib/domain/orders";

const STAGES = [
  { key: "PLACED", label: "Placed" },
  { key: "ACCEPTED", label: "Accepted" },
  { key: "PREPARING", label: "Preparing" },
  { key: "OUT_FOR_DELIVERY", label: "On the way" },
  { key: "DELIVERED", label: "Delivered" },
] as const;

function isTerminalStatus(status: string): boolean {
  return status === "DELIVERED" || status === "CANCELLED";
}

interface OrderTimelineCardProps {
  initialOrder: OrderView;
  onOrderUpdate?: (order: OrderView) => void;
  compact?: boolean;
}

export function OrderTimelineCard({
  initialOrder,
  onOrderUpdate,
  compact = false,
}: OrderTimelineCardProps) {
  const [order, setOrder] = useState<OrderView>(initialOrder);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [liveConnected, setLiveConnected] = useState(false);

  const orderId = order.id;
  const terminal = isTerminalStatus(order.status);

  useEffect(() => {
    if (terminal) {
      return;
    }

    const source = new EventSource(`/api/orders/${orderId}/events`);

    const onOpen = () => setLiveConnected(true);
    const onStatus = (event: MessageEvent) => {
      try {
        const updated = JSON.parse(event.data) as OrderView;
        setOrder(updated);
        onOrderUpdate?.(updated);
        if (isTerminalStatus(updated.status)) {
          setLiveConnected(false);
          source.close();
        }
      } catch {
        // Ignore malformed SSE event
      }
    };
    const onError = () => {
      setLiveConnected(false);
    };

    source.addEventListener("open", onOpen);
    source.addEventListener("status", onStatus as EventListener);
    source.addEventListener("error", onError);

    return () => {
      setLiveConnected(false);
      source.removeEventListener("open", onOpen);
      source.removeEventListener("status", onStatus as EventListener);
      source.removeEventListener("error", onError);
      source.close();
    };
  }, [orderId, terminal, onOrderUpdate]);

  async function handleCancel() {
    setCancelling(true);
    setCancelError(null);
    try {
      const res = await fetch(`/api/orders/${order.id}/cancel`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        setCancelError(data?.error?.message || "Could not cancel this order.");
        return;
      }
      setOrder(data as OrderView);
      onOrderUpdate?.(data as OrderView);
    } catch {
      setCancelError("Network error while cancelling order.");
    } finally {
      setCancelling(false);
    }
  }

  const activeStageIdx = STAGES.findIndex((s) => s.key === order.status);
  const placedTime = new Date(order.placed_at).toLocaleString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    day: "numeric",
    month: "short",
  });

  return (
    <div
      className={`rounded-2xl border bg-white shadow-xs ${
        order.status === "CANCELLED"
          ? "border-red-200"
          : order.status === "DELIVERED"
            ? "border-emerald-200"
            : "border-orange-200"
      } ${compact ? "p-3.5" : "p-5"}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-bold text-sm text-[#1f1a17]">
              {order.restaurant.name}
            </h3>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                order.status === "CANCELLED"
                  ? "bg-red-50 text-red-700 border border-red-200"
                  : order.status === "DELIVERED"
                    ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                    : "bg-orange-50 text-orange-800 border border-orange-200"
              }`}
            >
              {!terminal && (
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    liveConnected
                      ? "bg-[#ea580c] animate-pulse"
                      : "bg-amber-400"
                  }`}
                />
              )}
              {order.status.replaceAll("_", " ")}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-[#6b5e54]">
            {placedTime} · Order{" "}
            <code className="rounded bg-orange-50 px-1 py-0.5 text-[#1f1a17]">
              {order.id.slice(0, 8)}
            </code>
          </p>
        </div>

        <div className="text-right">
          <p className="font-bold text-sm text-[#1f1a17]">₹{order.total}</p>
          <p className="text-[11px] text-[#6b5e54]">
            {order.status === "DELIVERED"
              ? "Delivered"
              : order.status === "CANCELLED"
                ? "Cancelled"
                : `~${order.remaining_eta_minutes} min left`}
          </p>
        </div>
      </div>

      {/* Stepper */}
      {order.status !== "CANCELLED" ? (
        <div className="mt-3.5 grid grid-cols-5 gap-1.5">
          {STAGES.map((stage, idx) => {
            const done = activeStageIdx >= idx;
            const current = activeStageIdx === idx;
            return (
              <div key={stage.key} className="flex flex-col gap-1">
                <div
                  className={`h-1.5 w-full rounded-full transition-colors duration-300 ${
                    done
                      ? order.status === "DELIVERED"
                        ? "bg-emerald-600"
                        : "bg-[#ea580c]"
                      : "bg-[#efe5dc]"
                  } ${current && !terminal ? "animate-pulse" : ""}`}
                />
                <span
                  className={`text-[10px] leading-tight ${
                    current
                      ? "font-bold text-[#1f1a17]"
                      : done
                        ? "text-[#6b5e54]"
                        : "text-[#a6988d]"
                  }`}
                >
                  {stage.label}
                </span>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="mt-2.5 text-xs text-red-700 bg-red-50 rounded-lg px-3 py-1.5 border border-red-100">
          This order was cancelled.
        </p>
      )}

      {/* Items */}
      <ul className="mt-3 space-y-1 border-t border-[#efe5dc] pt-2.5 text-xs text-[#1f1a17]">
        {order.items.map((item) => (
          <li key={item.dish_id} className="flex justify-between gap-2">
            <span className="truncate">
              {item.quantity}× {item.name}
            </span>
            <span className="text-[#6b5e54] shrink-0">₹{item.line_total}</span>
          </li>
        ))}
      </ul>

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6b5e54]">
        <span className="truncate">Delivering to: {order.address.addressText}</span>
        {order.lifecycle.next_status &&
          order.lifecycle.next_transition_in_seconds !== null && (
            <span className="text-[#ea580c] font-medium shrink-0">
              Next: {order.lifecycle.next_status.replaceAll("_", " ")} (~
              {order.lifecycle.next_transition_in_seconds}s)
            </span>
          )}
      </div>

      {cancelError && (
        <p className="mt-2 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-red-700">
          {cancelError}
        </p>
      )}

      {order.cancellable && (
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            onClick={handleCancel}
            disabled={cancelling}
            className="rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60 transition cursor-pointer"
          >
            {cancelling ? "Cancelling..." : "Cancel Order"}
          </button>
        </div>
      )}
    </div>
  );
}
