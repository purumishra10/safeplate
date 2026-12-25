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
    <div className="space-y-7">
      <section className="rounded-[3px] border border-[#aca18f] bg-[#faf7f2] p-6 space-y-4">
        <div>
          <p className="font-mono-num text-[11px] font-semibold uppercase tracking-wider text-[#b83a14]">
            Group Dining · Per-Diner Guard Verification
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold text-[#1c1917]">
            Open a Group Table Session
          </h1>
          <p className="mt-1 text-sm text-[#575049] max-w-2xl">
            Generate a shared table link for friends. Each participant declares
            their own dietary rule and allergen exclusions so backend code
            verifies every dish per diner, while checkout remains restricted to
            you as the host.
          </p>
        </div>

        {error && (
          <div className="rounded-[3px] border border-[#d9b2b2] bg-[#f2e2e2] px-3.5 py-2.5 text-xs font-semibold text-[#9e2a2b]">
            {error}
          </div>
        )}

        {restaurants.length === 0 ? (
          <p className="text-sm text-[#575049]">
            No open restaurants matched your current city ({city}). Update your
            profile city or exclusions to open a table.
          </p>
        ) : (
          <div className="flex flex-col sm:flex-row gap-3 pt-1">
            <select
              value={selectedRestId}
              onChange={(e) => setSelectedRestId(e.target.value)}
              className="flex-1 rounded-[3px] border border-[#aca18f] bg-[#f4efe6] px-3.5 py-2.5 text-sm text-[#1c1917]"
            >
              {restaurants.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} · {r.cuisine} · Rating {r.rating.toFixed(1)} ({r.city})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={creating || !selectedRestId}
              onClick={() => void handleCreate()}
              className="rounded-[3px] border border-[#962d0d] bg-[#b83a14] px-5 py-2.5 text-xs font-semibold uppercase tracking-wider text-[#faf7f2] hover:bg-[#962d0d] disabled:opacity-60 transition-colors cursor-pointer shrink-0"
            >
              {creating ? "Opening Table..." : "Create Shared Table Link"}
            </button>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="font-mono-num text-xs font-semibold uppercase tracking-wider text-[#575049]">
          Your Recent Tables ({initialTables.length})
        </h2>
        {initialTables.length === 0 ? (
          <div className="rounded-[3px] border border-[#d6cec0] bg-[#faf7f2] p-8 text-center text-sm text-[#575049]">
            No group tables created yet. Select an open restaurant above to
            issue a shareable room code.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {initialTables.map((t) => (
              <Link
                key={t.id}
                href={`/table/${t.code}`}
                className="rounded-[3px] border border-[#d6cec0] bg-[#faf7f2] p-4 hover:border-[#b83a14] transition-colors flex items-start justify-between gap-3"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <code className="rounded-[2px] border border-[#d6cec0] bg-[#eae3d5] px-2 py-0.5 text-xs font-semibold text-[#1c1917]">
                      {t.code}
                    </code>
                    <span
                      className={`font-mono-num rounded-[2px] border px-2 py-0.5 text-[10px] font-semibold uppercase ${
                        t.status === "OPEN"
                          ? "bg-[#e4ede6] text-[#1e5631] border-[#b7cebd]"
                          : "bg-[#eae3d5] text-[#575049] border-[#d6cec0]"
                      }`}
                    >
                      {t.status}
                    </span>
                  </div>
                  <p className="mt-2 font-bold text-sm text-[#1c1917]">
                    {t.restaurant_name}
                  </p>
                  <p className="font-mono-num text-xs text-[#575049] mt-0.5">
                    {t.item_count} item(s) · ₹{t.total}
                  </p>
                </div>
                <span className="font-mono-num text-xs font-semibold text-[#b83a14]">
                  Open
                </span>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
