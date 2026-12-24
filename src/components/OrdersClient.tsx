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
    setOrders((prev) =>
      prev.map((o) => (o.id === updated.id ? updated : o))
    );
  }

  const activeOrders = orders.filter((o) => !isTerminal(o.status));
  const pastOrders = orders.filter((o) => isTerminal(o.status));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-[#1f1a17]">
            Your Orders
          </h1>
          <p className="text-sm text-[#6b5e54]">
            Live status updates powered by serverless SSE and deterministic
            order lifecycle simulation.
          </p>
        </div>
        <Link
          href="/chat"
          className="rounded-xl bg-[#ea580c] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#c2410c] transition"
        >
          Order with Genie →
        </Link>
      </div>

      {/* G2 "Your Usual?" Card */}
      {initialUsual && (
        <section
          className={`rounded-2xl border p-5 shadow-xs ${
            initialUsual.safety_ok
              ? "border-violet-200 bg-violet-50/60"
              : "border-red-200 bg-red-50/60"
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <span
                className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                  initialUsual.safety_ok
                    ? "bg-violet-200/80 text-violet-900"
                    : "bg-red-200 text-red-900"
                }`}
              >
                {initialUsual.safety_ok
                  ? "Your Usual · Guard-Verified"
                  : "Your Usual · Blocked by Safety Guard"}
              </span>
              <h2 className="mt-2 text-base font-bold text-[#1f1a17]">
                {initialUsual.restaurant.name} ·{" "}
                <span className="font-semibold text-[#6b5e54]">
                  {initialUsual.restaurant.cuisine}
                </span>
              </h2>
              <p className="mt-1 text-sm text-[#1f1a17]">
                {initialUsual.items
                  .map((i) => `${i.quantity}× ${i.name}`)
                  .join(", ")}
              </p>
              <p className="mt-1 text-xs text-[#6b5e54]">
                Delivered {initialUsual.order_count}× before · Current total{" "}
                <strong className="text-[#1f1a17]">₹{initialUsual.total}</strong>
              </p>
              {!initialUsual.safety_ok && (
                <p className="mt-2 rounded-lg border border-red-200 bg-white/80 px-3 py-1.5 text-xs font-medium text-red-700">
                  Cannot reorder safely: {initialUsual.blocked_reasons.join("; ")}
                </p>
              )}
            </div>

            {initialUsual.safety_ok ? (
              <Link
                href="/chat?usual=1"
                className="rounded-xl bg-[#1f1a17] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#3a322d] transition shrink-0"
              >
                Preview in Chat →
              </Link>
            ) : (
              <Link
                href="/profile"
                className="rounded-xl border border-red-300 bg-white px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 transition shrink-0"
              >
                Review Safety Profile
              </Link>
            )}
          </div>
        </section>
      )}

      {/* Active Orders */}
      {activeOrders.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-[#c2410c]">
            Active Orders ({activeOrders.length})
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
        <h2 className="text-sm font-bold uppercase tracking-wider text-[#6b5e54]">
          Past Orders ({pastOrders.length})
        </h2>
        {pastOrders.length === 0 && activeOrders.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#e5d8cc] bg-white p-10 text-center">
            <p className="text-base font-bold text-[#1f1a17]">
              No orders yet
            </p>
            <p className="mt-1 text-sm text-[#6b5e54]">
              Start a chat with Twiggy Genie to place your first guard-verified
              order.
            </p>
            <Link
              href="/chat"
              className="mt-4 inline-block rounded-xl bg-[#ea580c] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#c2410c] transition"
            >
              Open Genie Chat →
            </Link>
          </div>
        ) : pastOrders.length === 0 ? (
          <p className="text-xs text-[#6b5e54]">
            Your active orders will appear here once delivered or cancelled.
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
