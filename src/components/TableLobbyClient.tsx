"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { SearchRestaurantResult } from "@/lib/domain/search";
import type { TableSessionSummary } from "@/lib/domain/table";

interface TableLobbyClientProps {
  city: string;
  restaurants: SearchRestaurantResult[];
  initialTables: TableSessionSummary[];
}

export function TableLobbyClient({
  city,
  restaurants,
  initialTables,
}: TableLobbyClientProps) {
  const router = useRouter();
  const [selectedRestId, setSelectedRestId] = useState(
    restaurants[0]?.id ?? ""
  );
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCreate() {
    if (!selectedRestId || creating) return;
    setCreating(true);
    setError(null);
    try {
      const res = await fetch("/api/tables", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ restaurant_id: selectedRestId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Could not create table session.");
        return;
      }
      router.push(`/table/${data.session.code}`);
    } catch {
      setError("Network error while creating table session.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-[#efe5dc] bg-white p-6 shadow-xs space-y-4">
        <div>
          <span className="inline-block rounded-full bg-orange-100 text-orange-900 px-3 py-0.5 text-[11px] font-bold">
            Group Ordering · Per-Diner Safety Guards
          </span>
          <h1 className="mt-2.5 text-2xl font-extrabold text-[#1f1a17]">
            Start a Group Table Mode Order
          </h1>
          <p className="mt-1 text-sm text-[#6b5e54]">
            Share one link with friends. Each person enters their own diet and
            allergens — SafePlate checks every dish against the person eating it
            in backend code, and <strong>only you (the host)</strong> can
            confirm and place the order.
          </p>
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
            {error}
          </div>
        )}

        {restaurants.length === 0 ? (
          <p className="text-sm text-[#6b5e54]">
            No open restaurants matched your current city ({city}). Update your
            profile city or allergens to open a table.
          </p>
        ) : (
          <div className="flex flex-col sm:flex-row gap-3">
            <select
              value={selectedRestId}
              onChange={(e) => setSelectedRestId(e.target.value)}
              className="flex-1 rounded-xl border border-[#e5d8cc] bg-[#fffaf5] px-3.5 py-2.5 text-sm text-[#1f1a17]"
            >
              {restaurants.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} · {r.cuisine} · {r.rating.toFixed(1)}★ ({r.city})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={creating || !selectedRestId}
              onClick={() => void handleCreate()}
              className="rounded-xl bg-[#ea580c] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#c2410c] disabled:opacity-60 transition cursor-pointer shrink-0"
            >
              {creating ? "Creating..." : "Create Shared Table Link →"}
            </button>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-bold uppercase tracking-wider text-[#6b5e54]">
          Your Recent Tables ({initialTables.length})
        </h2>
        {initialTables.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#e5d8cc] bg-white p-8 text-center text-sm text-[#6b5e54]">
            You haven&rsquo;t opened any group tables yet. Pick a restaurant
            above to generate a shareable link.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {initialTables.map((t) => (
              <Link
                key={t.id}
                href={`/table/${t.code}`}
                className="rounded-2xl border border-[#efe5dc] bg-white p-4 shadow-xs hover:border-[#ea580c] transition flex items-start justify-between gap-3"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <code className="rounded bg-orange-50 px-2 py-0.5 text-xs font-bold text-[#c2410c]">
                      {t.code}
                    </code>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        t.status === "OPEN"
                          ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                          : "bg-zinc-100 text-zinc-700 border border-zinc-200"
                      }`}
                    >
                      {t.status}
                    </span>
                  </div>
                  <p className="mt-1.5 font-bold text-sm text-[#1f1a17]">
                    {t.restaurant_name}
                  </p>
                  <p className="text-xs text-[#6b5e54]">
                    {t.item_count} item(s) · ₹{t.total}
                  </p>
                </div>
                <span className="text-xs font-semibold text-[#ea580c]">
                  Open →
                </span>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
