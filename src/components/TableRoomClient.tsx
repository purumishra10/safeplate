"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import {
  DIETS,
  KNOWN_ALLERGENS,
  type Diet,
} from "@/lib/domain/constants";
import type { TableSessionView } from "@/lib/domain/table";
import { OrderTimelineCard } from "./OrderTimelineCard";

interface TableRoomClientProps {
  initialSession: TableSessionView;
  defaultDinerName: string;
}

export function TableRoomClient({
  initialSession,
  defaultDinerName,
}: TableRoomClientProps) {
  const [session, setSession] = useState<TableSessionView>(initialSession);
  const [dinerName, setDinerName] = useState(defaultDinerName);
  const [diet, setDiet] = useState<Diet>(initialSession.diner_filter.diet);
  const [allergens, setAllergens] = useState<string[]>(
    initialSession.diner_filter.allergens
  );
  const [copied, setCopied] = useState(false);
  const [loadingMenu, setLoadingMenu] = useState(false);
  const [addingDishId, setAddingDishId] = useState<string | null>(null);
  const [removingItemId, setRemovingItemId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [needsSecondConfirm, setNeedsSecondConfirm] = useState(
    initialSession.high_value_prompted
  );
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const refreshSession = useCallback(
    async (nextDiet: Diet, nextAllergens: string[]) => {
      setLoadingMenu(true);
      try {
        const params = new URLSearchParams({
          diet: nextDiet,
          allergens: nextAllergens.join(","),
        });
        const res = await fetch(
          `/api/tables/${session.code}?${params.toString()}`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const data = (await res.json()) as { session: TableSessionView };
        setSession(data.session);
        setNeedsSecondConfirm(data.session.high_value_prompted);
      } finally {
        setLoadingMenu(false);
      }
    },
    [session.code]
  );

  function handleDietChange(nextDiet: Diet) {
    setDiet(nextDiet);
    void refreshSession(nextDiet, allergens);
  }

  function handleToggleAllergen(item: string) {
    const next = allergens.includes(item)
      ? allergens.filter((a) => a !== item)
      : [...allergens, item];
    setAllergens(next);
    void refreshSession(diet, next);
  }

  async function handleCopyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked
    }
  }

  async function handleAddDish(dishId: string, dishName: string) {
    const name = dinerName.trim();
    if (!name) {
      setError("Please enter your name before adding a dish.");
      return;
    }
    setAddingDishId(dishId);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await fetch(`/api/tables/${session.code}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          diner_name: name,
          diet,
          allergens,
          dish_id: dishId,
          quantity: 1,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Dish blocked by safety guard.");
        return;
      }
      setSuccessMsg(`Added ${dishName} for ${name} (${diet}).`);
      await refreshSession(diet, allergens);
    } catch {
      setError("Network error while adding dish.");
    } finally {
      setAddingDishId(null);
    }
  }

  async function handleRemoveItem(itemId: string) {
    setRemovingItemId(itemId);
    setError(null);
    try {
      const res = await fetch(`/api/tables/${session.code}/items`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ item_id: itemId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setError(data?.error?.message || "Could not remove item.");
        return;
      }
      await refreshSession(diet, allergens);
    } finally {
      setRemovingItemId(null);
    }
  }

  async function handleConfirmOrder() {
    setConfirming(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await fetch(`/api/tables/${session.code}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirm_high_value: needsSecondConfirm ? true : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data?.error?.code === "HIGH_VALUE_CONFIRMATION_REQUIRED") {
          setNeedsSecondConfirm(true);
        }
        setError(data?.error?.message || "Could not confirm group order.");
        return;
      }
      setSuccessMsg("Group order placed! Live tracking active below.");
      await refreshSession(diet, allergens);
    } catch {
      setError("Network error while confirming group order.");
    } finally {
      setConfirming(false);
    }
  }

  const isOpen = session.status === "OPEN";

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <section className="rounded-2xl border border-[#efe5dc] bg-white p-5 shadow-xs flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <code className="rounded-lg bg-orange-50 border border-orange-200 px-2.5 py-0.5 text-xs font-extrabold text-[#c2410c]">
              TABLE {session.code}
            </code>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                isOpen
                  ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                  : "bg-zinc-100 text-zinc-700 border border-zinc-200"
              }`}
            >
              {session.status}
            </span>
            {session.is_host && (
              <span className="rounded-full bg-[#1f1a17] px-2.5 py-0.5 text-[10px] font-bold text-white">
                You are Host
              </span>
            )}
          </div>
          <h1 className="mt-2 text-xl sm:text-2xl font-extrabold text-[#1f1a17]">
            {session.restaurant.name}
          </h1>
          <p className="text-xs text-[#6b5e54]">
            {session.restaurant.cuisine} · {session.restaurant.city} ·{" "}
            {session.restaurant.rating.toFixed(1)}★ · Travel ~
            {session.restaurant.travel_minutes} min
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleCopyLink()}
            className="rounded-xl border border-[#e5d8cc] bg-[#fffaf5] px-4 py-2 text-xs font-semibold text-[#1f1a17] hover:bg-orange-50 transition cursor-pointer"
          >
            {copied ? "Link Copied! ✓" : "Copy Share Link"}
          </button>
          <button
            type="button"
            onClick={() => void refreshSession(diet, allergens)}
            className="rounded-xl border border-[#e5d8cc] bg-white px-3 py-2 text-xs font-semibold text-[#6b5e54] hover:bg-orange-50 transition cursor-pointer"
          >
            Refresh
          </button>
        </div>
      </section>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-800">
          {error}
        </div>
      )}
      {successMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
          {successMsg}
        </div>
      )}

      {/* Ordered State -> Live SSE Tracker */}
      {session.order && (
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-wider text-emerald-800">
              Group Order Placed · Live Tracking
            </h2>
            <Link
              href="/orders"
              className="text-xs font-semibold text-[#ea580c] hover:underline"
            >
              View in Orders →
            </Link>
          </div>
          <OrderTimelineCard initialOrder={session.order} />
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Left: Friend Profile Filter + Guarded Menu */}
        <div className="lg:col-span-2 space-y-4">
          {isOpen && (
            <section className="rounded-2xl border border-[#efe5dc] bg-white p-5 shadow-xs space-y-4">
              <div>
                <h2 className="text-sm font-bold text-[#1f1a17]">
                  1. Your Personal Safety Profile (Per Diner)
                </h2>
                <p className="text-xs text-[#6b5e54]">
                  Every dish you pick is checked against <strong>your</strong>{" "}
                  diet and allergens in backend code — even if the host has a
                  different diet.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#1f1a17]">
                    Your Name
                  </label>
                  <input
                    type="text"
                    value={dinerName}
                    onChange={(e) => setDinerName(e.target.value)}
                    placeholder="e.g. Aarav"
                    maxLength={40}
                    className="mt-1 w-full rounded-xl border border-[#e5d8cc] bg-[#fffaf5] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#1f1a17]">
                    Your Diet
                  </label>
                  <select
                    value={diet}
                    onChange={(e) => handleDietChange(e.target.value as Diet)}
                    className="mt-1 w-full rounded-xl border border-[#e5d8cc] bg-white px-3 py-2 text-sm capitalize"
                  >
                    {DIETS.map((d) => (
                      <option key={d} value={d}>
                        {d === "nonveg"
                          ? "Non-Veg"
                          : d.charAt(0).toUpperCase() + d.slice(1)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <span className="block text-xs font-semibold text-[#1f1a17]">
                  Your Blocked Allergens
                </span>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {KNOWN_ALLERGENS.map((item) => {
                    const selected = allergens.includes(item);
                    return (
                      <button
                        key={item}
                        type="button"
                        onClick={() => handleToggleAllergen(item)}
                        className={`rounded-full px-3 py-1 text-xs font-semibold border transition cursor-pointer ${
                          selected
                            ? "bg-red-600 text-white border-red-600"
                            : "bg-orange-50/50 text-[#1f1a17] border-[#e5d8cc] hover:bg-orange-100"
                        }`}
                      >
                        {item.replace("_", " ")}
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          {/* Menu List */}
          <section className="rounded-2xl border border-[#efe5dc] bg-white p-5 shadow-xs space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#1f1a17]">
                {isOpen
                  ? `2. Menu Checked for ${dinerName.trim() || "You"} (${diet})`
                  : "Restaurant Menu (Table Locked)"}
              </h2>
              {loadingMenu && (
                <span className="text-[11px] text-[#ea580c]">
                  Re-checking guard...
                </span>
              )}
            </div>

            <div className="divide-y divide-[#efe5dc]">
              {session.menu.map((dish) => (
                <div
                  key={dish.id}
                  className={`py-3 flex flex-wrap items-center justify-between gap-3 ${
                    dish.allowed ? "" : "opacity-80"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="text-sm font-semibold text-[#1f1a17]">
                        {dish.name}
                      </p>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold capitalize ${
                          dish.veg_type === "veg"
                            ? "bg-emerald-100 text-emerald-800"
                            : dish.veg_type === "egg"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-red-100 text-red-800"
                        }`}
                      >
                        {dish.veg_type}
                      </span>
                      {dish.jain_friendly && (
                        <span className="rounded bg-lime-100 px-1.5 py-0.5 text-[10px] font-semibold text-lime-800">
                          Jain
                        </span>
                      )}
                      <span className="rounded bg-orange-50 px-1.5 py-0.5 text-[10px] text-orange-800">
                        Spice {dish.spice_level}/5
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#6b5e54]">
                      ₹{dish.price} · ETA {dish.eta_minutes}m
                      {dish.allergens.length > 0
                        ? ` · Allergens: ${dish.allergens.join(", ")}`
                        : " · No listed allergens"}
                    </p>
                    {!dish.allowed && (
                      <p className="mt-1 text-[11px] font-medium text-red-700">
                        Blocked: {dish.blocked_reasons.join("; ")}
                      </p>
                    )}
                  </div>

                  {isOpen && (
                    <button
                      type="button"
                      disabled={addingDishId !== null}
                      onClick={() => void handleAddDish(dish.id, dish.name)}
                      className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition cursor-pointer shrink-0 ${
                        dish.allowed
                          ? "bg-[#ea580c] text-white hover:bg-[#c2410c]"
                          : "border border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                      }`}
                      title={
                        dish.allowed
                          ? "Add to group table"
                          : "Click to test backend guard block"
                      }
                    >
                      {addingDishId === dish.id
                        ? "Checking..."
                        : dish.allowed
                          ? "+ Add"
                          : "Blocked"}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Right Rail: Shared Table Cart & Host-Only Confirm */}
        <aside className="rounded-2xl border border-[#efe5dc] bg-white p-5 shadow-xs flex flex-col gap-4 h-fit lg:sticky lg:top-20">
          <div>
            <h2 className="text-base font-extrabold text-[#1f1a17]">
              Group Table ({session.item_count} item
              {session.item_count === 1 ? "" : "s"})
            </h2>
            <p className="text-xs text-[#6b5e54]">
              Each item verified for the diner who picked it.
            </p>
          </div>

          {session.items.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#e5d8cc] bg-[#fffaf5] p-5 text-center text-xs text-[#6b5e54]">
              No dishes added yet. Enter your name and add your safe pick!
            </div>
          ) : (
            <ul className="space-y-2.5">
              {session.items.map((item) => (
                <li
                  key={item.id}
                  className={`rounded-xl border p-3 text-xs space-y-1 ${
                    item.safety_ok
                      ? "border-[#efe5dc] bg-[#fffaf5]"
                      : "border-red-300 bg-red-50"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-bold text-[#1f1a17]">
                      {item.quantity}× {item.dish_name}
                    </p>
                    <span className="font-bold text-[#1f1a17] shrink-0">
                      ₹{item.line_total}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#6b5e54]">
                    For{" "}
                    <strong className="text-[#1f1a17]">
                      {item.diner_name}
                    </strong>{" "}
                    ({item.diner_diet}
                    {item.diner_allergens.length > 0
                      ? `, no ${item.diner_allergens.join(", ")}`
                      : ""}
                    ){" "}
                    <span
                      className={
                        item.safety_ok
                          ? "text-emerald-700 font-semibold"
                          : "text-red-700 font-semibold"
                      }
                    >
                      {item.safety_ok ? "· Guard ✓" : "· BLOCKED"}
                    </span>
                  </p>
                  {isOpen && (
                    <button
                      type="button"
                      disabled={removingItemId === item.id}
                      onClick={() => void handleRemoveItem(item.id)}
                      className="text-[10px] font-semibold text-red-600 hover:underline cursor-pointer"
                    >
                      {removingItemId === item.id ? "Removing..." : "Remove"}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {session.items.length > 0 && (
            <div className="border-t border-[#efe5dc] pt-3 space-y-2">
              {session.eta_minutes !== null && (
                <div className="flex justify-between text-xs text-[#6b5e54]">
                  <span>Estimated delivery</span>
                  <span className="font-semibold text-[#1f1a17]">
                    {session.eta_minutes} min
                  </span>
                </div>
              )}
              <div className="flex justify-between text-base font-extrabold text-[#1f1a17]">
                <span>Group Total</span>
                <span>₹{session.total}</span>
              </div>
              {session.needs_extra_confirmation && isOpen && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                  Total exceeds ₹2,000 — host must confirm twice.
                </p>
              )}
            </div>
          )}

          {/* Host-Only Confirmation Panel */}
          {isOpen && (
            <div className="pt-1">
              {session.is_host ? (
                <button
                  type="button"
                  disabled={
                    confirming ||
                    session.items.length === 0 ||
                    !session.all_items_safe
                  }
                  onClick={() => void handleConfirmOrder()}
                  className="w-full rounded-xl bg-emerald-600 py-3 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 transition cursor-pointer"
                >
                  {confirming
                    ? "Placing Group Order..."
                    : needsSecondConfirm
                      ? `Confirm High-Value Order (2nd Step · ₹${session.total})`
                      : `Confirm & Place Group Order (₹${session.total})`}
                </button>
              ) : (
                <div className="rounded-xl border border-[#efe5dc] bg-[#fffaf5] px-3.5 py-2.5 text-[11px] text-[#6b5e54]">
                  <strong className="text-[#1f1a17]">Host-only checkout:</strong>{" "}
                  Only the table host can confirm and place this group order.
                </div>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
