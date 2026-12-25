"use client";

import { useEffect, useState } from "react";
import type { OrderView } from "@/lib/domain/orders";

const STAGES = [
  { key: "PLACED", label: "Placed" },
  { key: "ACCEPTED", label: "Accepted" },
  { key: "PREPARING", label: "Preparing" },
  { key: "OUT_FOR_DELIVERY", label: "Dispatched" },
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
      className={`rounded-[3px] border bg-[#faf7f2] ${
        order.status === "CANCELLED"
          ? "border-[#d9b2b2]"
          : order.status === "DELIVERED"
            ? "border-[#b7cebd]"
            : "border-[#aca18f]"
      } ${compact ? "p-3.5" : "p-5"}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-bold text-sm text-[#1c1917]">
              {order.restaurant.name}
            </h3>
            <span
              className={`font-mono-num inline-flex items-center gap-1.5 rounded-[2px] border px-2 py-0.5 text-[10px] font-semibold uppercase ${
                order.status === "CANCELLED"
                  ? "bg-[#f2e2e2] text-[#9e2a2b] border-[#d9b2b2]"
                  : order.status === "DELIVERED"
                    ? "bg-[#e4ede6] text-[#1e5631] border-[#b7cebd]"
                    : "bg-[#f2e4dc] text-[#b83a14] border-[#d8c396]"
              }`}
            >
              {!terminal && (
                <span
                  className={`h-1.5 w-1.5 ${
                    liveConnected
                      ? "bg-[#b83a14] animate-pulse"
                      : "bg-[#855800]"
                  }`}
                />
              )}
              {order.status.replaceAll("_", " ")}
            </span>
          </div>
          <p className="font-mono-num mt-1 text-[11px] text-[#575049]">
            {placedTime} · ID{" "}
            <code className="rounded-[2px] bg-[#eae3d5] px-1 py-0.5 text-[#1c1917]">
              {order.id.slice(0, 8)}
            </code>
          </p>
        </div>

        <div className="text-right">
          <p className="font-mono-num font-semibold text-sm text-[#1c1917]">
            ₹{order.total}
          </p>
          <p className="font-mono-num text-[11px] text-[#575049]">
            {order.status === "DELIVERED"
              ? "Completed"
              : order.status === "CANCELLED"
                ? "Voided"
                : `${order.remaining_eta_minutes}m est.`}
          </p>
        </div>
      </div>

      {/* Architectural Stepper */}
      {order.status !== "CANCELLED" ? (
        <div className="mt-3.5 grid grid-cols-5 gap-1.5">
          {STAGES.map((stage, idx) => {
            const done = activeStageIdx >= idx;
            const current = activeStageIdx === idx;
            return (
              <div key={stage.key} className="flex flex-col gap-1">
                <div
                  className={`h-1.5 w-full transition-colors duration-300 ${
                    done
                      ? order.status === "DELIVERED"
                        ? "bg-[#1e5631]"
                        : "bg-[#b83a14]"
                      : "bg-[#eae3d5]"
                  } ${current && !terminal ? "animate-pulse" : ""}`}
                />
                <span
                  className={`font-mono-num text-[10px] leading-tight ${
                    current
                      ? "font-semibold text-[#1c1917]"
                      : done
                        ? "text-[#575049]"
                        : "text-[#8a8177]"
                  }`}
                >
                  {stage.label}
                </span>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="mt-2.5 text-xs text-[#9e2a2b] bg-[#f2e2e2] rounded-[2px] px-3 py-1.5 border border-[#d9b2b2]">
          Order cancelled before kitchen preparation began.
        </p>
      )}

      {/* Items */}
      <ul className="mt-3 space-y-1 border-t border-[#d6cec0] pt-2.5 text-xs text-[#1c1917]">
        {order.items.map((item) => (
          <li key={item.dish_id} className="flex justify-between gap-2">
            <span className="truncate">
              <span className="font-mono-num">{item.quantity}x</span>{" "}
              {item.name}
            </span>
            <span className="font-mono-num text-[#575049] shrink-0">
              ₹{item.line_total}
            </span>
          </li>
        ))}
      </ul>

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#575049]">
        <span className="truncate">Address: {order.address.addressText}</span>
        {order.lifecycle.next_status &&
          order.lifecycle.next_transition_in_seconds !== null && (
            <span className="font-mono-num text-[#b83a14] font-medium shrink-0">
              Next: {order.lifecycle.next_status.replaceAll("_", " ")} (
              {order.lifecycle.next_transition_in_seconds}s)
            </span>
          )}
      </div>

      {cancelError && (
        <p className="mt-2 rounded-[2px] border border-[#d9b2b2] bg-[#f2e2e2] px-2.5 py-1.5 text-xs text-[#9e2a2b]">
          {cancelError}
        </p>
      )}

      {order.cancellable && (
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            onClick={handleCancel}
            disabled={cancelling}
            className="rounded-[2px] border border-[#d9b2b2] bg-[#f4efe6] px-3 py-1.5 text-xs font-semibold text-[#9e2a2b] hover:bg-[#f2e2e2] disabled:opacity-60 transition-colors cursor-pointer"
          >
            {cancelling ? "Cancelling..." : "Cancel Order"}
          </button>
        </div>
      )}
    </div>
  );
}
