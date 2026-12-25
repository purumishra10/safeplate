"use client";

import Link from "next/link";
import { useState } from "react";
import type { OrderView } from "@/lib/domain/orders";
import type { UsualOrderView } from "@/lib/domain/usual";
import { OrderTimelineCard } from "./OrderTimelineCard";

interface OrdersClientProps {
  initialOrders: OrderView[];
  initialUsual: UsualOrderView | null;
}

function isTerminal(status: string): boolean {
  return status === "DELIVERED" || status === "CANCELLED";
}

export function OrdersClient({
  initialOrders,
  initialUsual,
}: OrdersClientProps) {
  const [orders, setOrders] = useState<OrderView[]>(initialOrders);

  function handleOrderUpdate(updated: OrderView) {
    setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
  }

  const activeOrders = orders.filter((o) => !isTerminal(o.status));
  const pastOrders = orders.filter((o) => isTerminal(o.status));

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#d6cec0] pb-4">
        <div>
          <p className="font-mono-num text-[11px] font-semibold uppercase tracking-wider text-[#575049]">
            Order Ledger &amp; Live SSE Stream
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#1c1917] mt-0.5">
            Your Orders
          </h1>
        </div>
        <Link
          href="/chat"
          className="rounded-[3px] border border-[#962d0d] bg-[#b83a14] px-4 py-2 text-xs font-semibold text-[#faf7f2] hover:bg-[#962d0d] transition-colors"
        >
          Order in Genie Chat
        </Link>
      </div>

      {/* G2 "Your Usual" Card */}
      {initialUsual && (
        <section
          className={`rounded-[3px] border p-5 bg-[#faf7f2] ${
            initialUsual.safety_ok ? "border-[#b7cebd]" : "border-[#d9b2b2]"
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <span
                className={`font-mono-num inline-block rounded-[2px] border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                  initialUsual.safety_ok
                    ? "bg-[#e4ede6] text-[#1e5631] border-[#b7cebd]"
                    : "bg-[#f2e2e2] text-[#9e2a2b] border-[#d9b2b2]"
                }`}
              >
                {initialUsual.safety_ok
                  ? "Preference Memory · Guard Verified"
                  : "Preference Memory · Blocked by Current Profile"}
              </span>
              <h2 className="mt-2 text-lg font-bold text-[#1c1917]">
                {initialUsual.restaurant.name}{" "}
                <span className="text-sm font-normal text-[#575049]">
                  · {initialUsual.restaurant.cuisine}
                </span>
              </h2>
              <p className="mt-1 text-sm text-[#1c1917]">
                {initialUsual.items
                  .map((i) => `${i.quantity}x ${i.name}`)
                  .join(", ")}
              </p>
              <p className="font-mono-num mt-1 text-xs text-[#575049]">
                Delivered {initialUsual.order_count}x previously · Current
                subtotal ₹{initialUsual.total}
              </p>
              {!initialUsual.safety_ok && (
                <p className="mt-2 rounded-[2px] border border-[#d9b2b2] bg-[#f2e2e2] px-3 py-1.5 text-xs font-medium text-[#9e2a2b]">
                  Blocked reason: {initialUsual.blocked_reasons.join("; ")}
                </p>
              )}
            </div>

            {initialUsual.safety_ok ? (
              <Link
                href="/chat?usual=1"
                className="rounded-[3px] border border-[#1c1917] bg-[#1c1917] px-4 py-2 text-xs font-semibold text-[#faf7f2] hover:bg-[#332e2a] transition-colors shrink-0"
              >
                Load Preview in Chat
              </Link>
            ) : (
              <Link
                href="/profile"
                className="rounded-[3px] border border-[#d9b2b2] bg-[#f4efe6] px-4 py-2 text-xs font-semibold text-[#9e2a2b] hover:bg-[#f2e2e2] transition-colors shrink-0"
              >
                Inspect Safety Profile
              </Link>
            )}
          </div>
        </section>
      )}

      {/* Active Orders */}
      {activeOrders.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-mono-num text-xs font-semibold uppercase tracking-wider text-[#b83a14]">
            In Progress ({activeOrders.length})
          </h2>
          <div className="space-y-3">
            {activeOrders.map((order) => (
              <OrderTimelineCard
                key={order.id}
                initialOrder={order}
                onOrderUpdate={handleOrderUpdate}
              />
            ))}
          </div>
        </section>
      )}

      {/* Past Orders */}
      <section className="space-y-3">
        <h2 className="font-mono-num text-xs font-semibold uppercase tracking-wider text-[#575049]">
          Completed &amp; Voided ({pastOrders.length})
        </h2>
        {pastOrders.length === 0 && activeOrders.length === 0 ? (
          <div className="rounded-[3px] border border-[#d6cec0] bg-[#faf7f2] p-10 text-center">
            <p className="font-display text-lg font-bold text-[#1c1917]">
              No orders recorded yet
            </p>
            <p className="mt-1 text-sm text-[#575049]">
              Open Twiggy Genie to search safe dishes and place your first
              verified order.
            </p>
            <Link
              href="/chat"
              className="mt-4 inline-block rounded-[3px] border border-[#962d0d] bg-[#b83a14] px-5 py-2.5 text-xs font-semibold text-[#faf7f2] hover:bg-[#962d0d] transition-colors"
            >
              Open Genie Chat
            </Link>
          </div>
        ) : pastOrders.length === 0 ? (
          <p className="text-xs text-[#575049]">
            Active orders move to this archive once delivered or cancelled.
          </p>
        ) : (
          <div className="space-y-3">
            {pastOrders.map((order) => (
              <OrderTimelineCard
                key={order.id}
                initialOrder={order}
                onOrderUpdate={handleOrderUpdate}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
