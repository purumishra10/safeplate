"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { DIETS, KNOWN_ALLERGENS, type Diet } from "@/lib/domain/constants";
import type { TableSessionView } from "@/lib/domain/table";
import { DietMark } from "./BrandMarks";
import { OrderTimelineCard } from "./OrderTimelineCard";
import { MenuRowSkeleton } from "./Skeleton";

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
      setSuccessMsg("Group order placed. Live status tracking is active below.");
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
      <section className="rounded-[3px] border border-[#aca18f] bg-[#faf7f2] p-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 font-mono-num">
            <code className="rounded-[2px] bg-[#eae3d5] border border-[#d6cec0] px-2.5 py-0.5 text-xs font-semibold text-[#1c1917]">
              TABLE {session.code}
            </code>
            <span
              className={`rounded-[2px] border px-2 py-0.5 text-[10px] font-semibold uppercase ${
                isOpen
                  ? "bg-[#e4ede6] text-[#1e5631] border-[#b7cebd]"
                  : "bg-[#eae3d5] text-[#575049] border-[#d6cec0]"
              }`}
            >
              {session.status}
            </span>
            {session.is_host && (
              <span className="rounded-[2px] bg-[#1c1917] px-2 py-0.5 text-[10px] font-semibold uppercase text-[#faf7f2]">
                Host Session
              </span>
            )}
          </div>
          <h1 className="mt-2 text-2xl font-bold text-[#1c1917]">
            {session.restaurant.name}
          </h1>
          <p className="font-mono-num text-xs text-[#575049] mt-0.5">
            {session.restaurant.cuisine} · {session.restaurant.city} · Rating{" "}
            {session.restaurant.rating.toFixed(1)} · Travel{" "}
            {session.restaurant.travel_minutes}m
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleCopyLink()}
            className="rounded-[3px] border border-[#aca18f] bg-[#f4efe6] px-4 py-2 text-xs font-semibold text-[#1c1917] hover:bg-[#eae3d5] transition-colors cursor-pointer"
          >
            {copied ? "Share Link Copied" : "Copy Share Link"}
          </button>
          <button
            type="button"
            onClick={() => void refreshSession(diet, allergens)}
            className="rounded-[3px] border border-[#d6cec0] bg-[#faf7f2] px-3 py-2 text-xs font-semibold text-[#575049] hover:bg-[#eae3d5] transition-colors cursor-pointer"
          >
            Refresh
          </button>
        </div>
      </section>

      {error && (
        <div className="rounded-[3px] border border-[#d9b2b2] bg-[#f2e2e2] px-4 py-2.5 text-xs font-semibold text-[#9e2a2b]">
          {error}
        </div>
      )}
      {successMsg && (
        <div className="rounded-[3px] border border-[#b7cebd] bg-[#e4ede6] px-4 py-2.5 text-xs font-semibold text-[#1e5631]">
          {successMsg}
        </div>
      )}

      {/* Ordered State -> Live SSE Tracker */}
      {session.order && (
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="font-mono-num text-xs font-semibold uppercase tracking-wider text-[#1e5631]">
              Group Order Confirmed · Live Tracking
            </h2>
            <Link
              href="/orders"
              className="text-xs font-semibold text-[#b83a14] hover:underline"
            >
              Open Orders Ledger
            </Link>
          </div>
          <OrderTimelineCard initialOrder={session.order} />
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Left: Friend Profile Filter + Guarded Menu */}
        <div className="lg:col-span-2 space-y-4">
          {isOpen && (
            <section className="rounded-[3px] border border-[#d6cec0] bg-[#faf7f2] p-5 space-y-4">
              <div>
                <h2 className="text-base font-bold text-[#1c1917]">
                  1. Your Personal Diner Profile
                </h2>
                <p className="text-xs text-[#575049]">
                  Every dish you add is validated against your own diet and
                  allergen rules in backend code, independent of the host.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-[#1c1917]">
                    Your Name
                  </label>
                  <input
                    type="text"
                    value={dinerName}
                    onChange={(e) => setDinerName(e.target.value)}
                    placeholder="e.g. Aarav"
                    maxLength={40}
                    className="mt-1 w-full rounded-[3px] border border-[#aca18f] bg-[#f4efe6] px-3 py-2 text-sm text-[#1c1917]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-[#1c1917]">
                    Your Diet Rule
                  </label>
                  <select
                    value={diet}
                    onChange={(e) => handleDietChange(e.target.value as Diet)}
                    className="mt-1 w-full rounded-[3px] border border-[#aca18f] bg-[#f4efe6] px-3 py-2 text-sm capitalize text-[#1c1917]"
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
                <span className="block text-xs font-semibold uppercase tracking-wider text-[#1c1917]">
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
                        className={`rounded-[2px] border px-3 py-1 font-mono-num text-xs font-semibold uppercase transition-colors cursor-pointer ${
                          selected
                            ? "bg-[#9e2a2b] text-[#faf7f2] border-[#9e2a2b]"
                            : "bg-[#f4efe6] text-[#1c1917] border-[#d6cec0] hover:bg-[#eae3d5]"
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
          <section className="rounded-[3px] border border-[#d6cec0] bg-[#faf7f2] p-5 space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-[#d6cec0] pb-2.5">
              <h2 className="text-base font-bold text-[#1c1917]">
                {isOpen
                  ? `2. Menu Verified for ${dinerName.trim() || "Current Diner"} (${diet})`
                  : "Restaurant Menu (Locked)"}
              </h2>
              {loadingMenu && (
                <span className="font-mono-num text-[11px] text-[#b83a14]">
                  Re-evaluating guard...
                </span>
              )}
            </div>

            {loadingMenu ? (
              <MenuRowSkeleton rows={6} />
            ) : (
              <div className="divide-y divide-[#d6cec0]">
                {session.menu.map((dish) => (
                  <div
                    key={dish.id}
                    className={`py-3.5 flex flex-wrap items-center justify-between gap-3 ${
                      dish.allowed ? "" : "opacity-80"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <DietMark
                          vegType={dish.veg_type}
                          jainFriendly={dish.jain_friendly}
                          showLabel
                        />
                        <p className="text-sm font-semibold text-[#1c1917]">
                          {dish.name}
                        </p>
                        <span className="font-mono-num rounded-[2px] border border-[#d6cec0] bg-[#eae3d5] px-1.5 py-0.5 text-[10px] text-[#575049]">
                          SPICE {dish.spice_level}/5
                        </span>
                      </div>
                      <p className="font-mono-num mt-1 text-[11px] text-[#575049]">
                        ₹{dish.price} · ETA {dish.eta_minutes}m
                        {dish.allergens.length > 0
                          ? ` · tags: ${dish.allergens.join(", ")}`
                          : " · tags: none"}
                      </p>
                      {!dish.allowed && (
                        <p className="mt-1 text-[11px] font-medium text-[#9e2a2b]">
                          Blocked: {dish.blocked_reasons.join("; ")}
                        </p>
                      )}
                    </div>

                    {isOpen && (
                      <button
                        type="button"
                        disabled={addingDishId !== null}
                        onClick={() => void handleAddDish(dish.id, dish.name)}
                        className={`rounded-[3px] border px-3.5 py-1.5 font-mono-num text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
                          dish.allowed
                            ? "border-[#962d0d] bg-[#b83a14] text-[#faf7f2] hover:bg-[#962d0d]"
                            : "border-[#d9b2b2] bg-[#f2e2e2] text-[#9e2a2b] hover:bg-[#ebd3d3]"
                        }`}
                        title={
                          dish.allowed
                            ? "Add to group table"
                            : "Click to verify backend guard rejection"
                        }
                      >
                        {addingDishId === dish.id
                          ? "Checking..."
                          : dish.allowed
                            ? "Add Item"
                            : "Blocked"}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right Rail: Shared Table Cart & Host-Only Confirm */}
        <aside className="rounded-[3px] border border-[#aca18f] bg-[#faf7f2] p-5 flex flex-col gap-4 h-fit lg:sticky lg:top-20">
          <div className="border-b border-[#d6cec0] pb-3">
            <h2 className="text-lg font-bold text-[#1c1917]">
              Group Ledger ({session.item_count})
            </h2>
            <p className="text-xs text-[#575049]">
              Every item checked against its assigned diner.
            </p>
          </div>

          {session.items.length === 0 ? (
            <div className="rounded-[3px] border border-[#d6cec0] bg-[#f4efe6] p-5 text-center text-xs text-[#575049]">
              No dishes added yet. Set your profile on the left and add a pick.
            </div>
          ) : (
            <ul className="space-y-2.5">
              {session.items.map((item) => (
                <li
                  key={item.id}
                  className={`rounded-[3px] border p-3 text-xs space-y-1 ${
                    item.safety_ok
                      ? "border-[#d6cec0] bg-[#f4efe6]"
                      : "border-[#d9b2b2] bg-[#f2e2e2]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold text-[#1c1917]">
                      <span className="font-mono-num">{item.quantity}x</span>{" "}
                      {item.dish_name}
                    </p>
                    <span className="font-mono-num font-semibold text-[#1c1917] shrink-0">
                      ₹{item.line_total}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#575049]">
                    For{" "}
                    <strong className="text-[#1c1917]">
                      {item.diner_name}
                    </strong>{" "}
                    ({item.diner_diet}
                    {item.diner_allergens.length > 0
                      ? `, no ${item.diner_allergens.join(", ")}`
                      : ""}
                    ) ·{" "}
                    <span
                      className={`font-mono-num font-semibold ${
                        item.safety_ok ? "text-[#1e5631]" : "text-[#9e2a2b]"
                      }`}
                    >
                      {item.safety_ok ? "GUARD PASSED" : "BLOCKED"}
                    </span>
                  </p>
                  {isOpen && (
                    <button
                      type="button"
                      disabled={removingItemId === item.id}
                      onClick={() => void handleRemoveItem(item.id)}
                      className="font-mono-num text-[10px] font-semibold text-[#9e2a2b] hover:underline cursor-pointer"
                    >
                      {removingItemId === item.id ? "Removing..." : "Remove"}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {session.items.length > 0 && (
            <div className="border-t border-[#d6cec0] pt-3 space-y-2">
              {session.eta_minutes !== null && (
                <div className="flex justify-between text-xs text-[#575049]">
                  <span>Estimated delivery</span>
                  <span className="font-mono-num font-semibold text-[#1c1917]">
                    {session.eta_minutes}m
                  </span>
                </div>
              )}
              <div className="flex justify-between text-base font-bold text-[#1c1917]">
                <span>Group Total</span>
                <span className="font-mono-num">₹{session.total}</span>
              </div>
              {session.needs_extra_confirmation && isOpen && (
                <p className="rounded-[2px] border border-[#d8c396] bg-[#f2ead8] px-2.5 py-1.5 text-[11px] text-[#855800]">
                  Order exceeds ₹2,000. Host must confirm twice.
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
                  className="w-full rounded-[3px] border border-[#1e5631] bg-[#1e5631] py-3 text-xs font-semibold uppercase tracking-wider text-[#faf7f2] hover:bg-[#164225] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {confirming
                    ? "Placing Group Order..."
                    : needsSecondConfirm
                      ? `Confirm High-Value Order (Step 2 · ₹${session.total})`
                      : `Confirm & Place Group Order (₹${session.total})`}
                </button>
              ) : (
                <div className="rounded-[3px] border border-[#d6cec0] bg-[#f4efe6] px-3.5 py-2.5 text-[11px] text-[#575049]">
                  <strong className="text-[#1c1917]">Host-only checkout:</strong>{" "}
                  Only the table host account can confirm and place this order.
                </div>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
