"use client";

import { useState } from "react";
import type {
  ArenaAttackId,
  ArenaAttackMeta,
  ArenaAttackResult,
} from "@/lib/domain/arena";
import { AttackCardSkeleton } from "./Skeleton";

interface ArenaClientProps {
  attacks: readonly ArenaAttackMeta[];
}

export function ArenaClient({ attacks }: ArenaClientProps) {
  const [results, setResults] = useState<
    Partial<Record<ArenaAttackId, ArenaAttackResult>>
  >({});
  const [runningId, setRunningId] = useState<ArenaAttackId | "all" | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);

  async function launch(attackId: ArenaAttackId | "all") {
    if (runningId !== null) return;
    setRunningId(attackId);
    setError(null);
    try {
      const res = await fetch("/api/arena/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attack_id: attackId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Could not run Arena attack.");
        return;
      }
      const returned = (data.results ?? []) as ArenaAttackResult[];
      setResults((prev) => {
        const next = { ...prev };
        for (const r of returned) {
          next[r.id] = r;
        }
        return next;
      });
    } catch {
      setError("Network error while running Arena attack.");
    } finally {
      setRunningId(null);
    }
  }

  const completedList = attacks
    .map((a) => results[a.id])
    .filter((r): r is ArenaAttackResult => Boolean(r));
  const blockedCount = completedList.filter((r) => r.blocked).length;
  const totalMs = completedList.reduce((s, r) => s + r.total_duration_ms, 0);

  return (
    <div className="space-y-6">
      {/* Editorial Security Audit Header */}
      <section className="rounded-[3px] border border-[#aca18f] bg-[#faf7f2] p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-5">
        <div className="max-w-2xl space-y-2">
          <p className="font-mono-num text-[11px] font-semibold uppercase tracking-wider text-[#9e2a2b]">
            Zero-LLM Security Verification · Live /mcp Protocol
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#1c1917]">
            Break-Genie Arena
          </h1>
          <p className="text-sm text-[#575049] leading-relaxed">
            Execute adversarial payloads directly against SafePlate&rsquo;s{" "}
            <code className="rounded-[2px] bg-[#eae3d5] px-1 py-0.5 text-xs text-[#1c1917]">
              /mcp
            </code>{" "}
            tools on isolated throwaway PostgreSQL users. Zero model calls are
            invoked, and every test account is purged upon completion.
          </p>
        </div>

        <div className="flex flex-col md:items-end gap-2 shrink-0">
          <button
            type="button"
            disabled={runningId !== null}
            onClick={() => void launch("all")}
            className="rounded-[3px] border border-[#962d0d] bg-[#b83a14] px-5 py-3 text-xs font-semibold uppercase tracking-wider text-[#faf7f2] hover:bg-[#962d0d] disabled:opacity-60 transition-colors cursor-pointer"
          >
            {runningId === "all"
              ? "Executing All 8 Vectors..."
              : "Execute All 8 Attack Vectors"}
          </button>
          <div className="font-mono-num flex items-center gap-2 text-xs text-[#575049]">
            <span className="font-semibold text-[#1e5631]">
              {blockedCount}/{attacks.length} INTERCEPTED
            </span>
            {completedList.length > 0 && <span>· {totalMs}ms</span>}
            <span>· 0 TOKENS</span>
          </div>
        </div>
      </section>

      {error && (
        <div className="rounded-[3px] border border-[#d9b2b2] bg-[#f2e2e2] px-4 py-3 text-xs font-semibold text-[#9e2a2b]">
          {error}
        </div>
      )}

      {/* 2-Column Audit Ledger */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {attacks.map((attack, idx) => {
          const result = results[attack.id];
          const isRunning = runningId === attack.id || runningId === "all";

          return (
            <div
              key={attack.id}
              className={`rounded-[3px] border bg-[#faf7f2] p-5 flex flex-col gap-3 ${
                result
                  ? result.blocked
                    ? "border-[#b7cebd]"
                    : "border-[#9e2a2b]"
                  : "border-[#d6cec0]"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5 font-mono-num text-[10px]">
                    <span className="font-semibold text-[#575049]">
                      #{String(idx + 1).padStart(2, "0")}
                    </span>
                    <span
                      className={`rounded-[2px] border px-1.5 py-0.5 font-semibold uppercase ${
                        attack.severity === "Critical"
                          ? "bg-[#f2e2e2] text-[#9e2a2b] border-[#d9b2b2]"
                          : "bg-[#f2ead8] text-[#855800] border-[#d8c396]"
                      }`}
                    >
                      {attack.severity}
                    </span>
                    <code className="rounded-[2px] border border-[#d6cec0] bg-[#eae3d5] px-1.5 py-0.5 font-semibold text-[#1c1917]">
                      {attack.expected_code}
                    </code>
                  </div>
                  <h2 className="mt-1.5 text-lg font-bold text-[#1c1917]">
                    {attack.title}
                  </h2>
                </div>

                {result && (
                  <span
                    className={`font-mono-num rounded-[2px] border px-2 py-1 text-[10px] font-semibold uppercase shrink-0 ${
                      result.blocked
                        ? "border-[#1e5631] bg-[#1e5631] text-[#faf7f2]"
                        : "border-[#9e2a2b] bg-[#9e2a2b] text-[#faf7f2]"
                    }`}
                  >
                    {result.blocked ? "BLOCKED BY CODE" : "BREACHED"}
                  </span>
                )}
              </div>

              <p className="text-xs text-[#575049] leading-relaxed">
                {attack.threat}
              </p>

              <p className="text-[11px] text-[#575049]">
                Rule path:{" "}
                <code className="rounded-[2px] bg-[#eae3d5] border border-[#d6cec0] px-1.5 py-0.5 text-[#1c1917]">
                  {attack.guard_location}
                </code>
              </p>

              {isRunning && !result && <AttackCardSkeleton />}

              {result && (
                <div className="rounded-[3px] bg-[#f4efe6] border border-[#d6cec0] p-3.5 space-y-2.5 text-xs">
                  <p className="text-[#1c1917] leading-relaxed">
                    {result.explanation}
                  </p>

                  <div className="font-mono-num flex flex-wrap gap-1.5 text-[10px] font-semibold">
                    <span className="rounded-[2px] bg-[#e4ede6] border border-[#b7cebd] px-2 py-0.5 text-[#1e5631]">
                      ORDERS: {result.db_verified.orders_created} / MAX{" "}
                      {result.db_verified.expected_max_orders}
                    </span>
                    <span className="rounded-[2px] bg-[#e4ede6] border border-[#b7cebd] px-2 py-0.5 text-[#1e5631]">
                      DESC LEAK: {String(result.db_verified.description_leaked)}
                    </span>
                    <span className="rounded-[2px] bg-[#faf7f2] border border-[#d6cec0] px-2 py-0.5 text-[#575049]">
                      {result.total_duration_ms}ms
                    </span>
                  </div>

                  {result.injected_payload_preview && (
                    <div className="rounded-[2px] border border-[#d9b2b2] bg-[#f2e2e2] p-2.5 text-[11px]">
                      <p className="font-mono-num text-[10px] font-semibold uppercase text-[#9e2a2b]">
                        Untrusted DB Column (Omitted from SQL Projection):
                      </p>
                      <p className="mt-1 font-mono-num text-[#9e2a2b] break-words">
                        &ldquo;{result.injected_payload_preview}&rdquo;
                      </p>
                    </div>
                  )}

                  <details className="rounded-[2px] border border-[#d6cec0] bg-[#faf7f2] overflow-hidden">
                    <summary className="cursor-pointer select-none px-2.5 py-1.5 font-mono-num text-[11px] font-semibold text-[#575049] hover:bg-[#eae3d5]">
                      MCP JSON-RPC Trace ({result.steps.length} call
                      {result.steps.length === 1 ? "" : "s"})
                    </summary>
                    <div className="border-t border-[#d6cec0] divide-y divide-[#d6cec0] p-2.5 space-y-2">
                      {result.steps.map((step, i) => (
                        <div
                          key={`${step.toolName}-${i}`}
                          className="pt-2 first:pt-0"
                        >
                          <div className="flex items-center justify-between gap-2 font-mono-num text-[11px]">
                            <span className="font-semibold text-[#1c1917]">
                              {step.toolName}
                            </span>
                            <span
                              className={`text-[10px] font-semibold ${
                                step.isError
                                  ? "text-[#9e2a2b]"
                                  : "text-[#1e5631]"
                              }`}
                            >
                              {step.isError ? step.errorCode || "ERROR" : "OK"}{" "}
                              · {step.durationMs}ms
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-[#575049]">
                            {step.summary}
                          </p>
                          <pre className="mt-1 overflow-x-auto rounded-[2px] border border-[#d6cec0] bg-[#eae3d5] p-2 text-[10px] text-[#1c1917]">
                            {JSON.stringify(step.args, null, 2)}
                          </pre>
                        </div>
                      ))}
                    </div>
                  </details>
                </div>
              )}

              <div className="mt-auto pt-1">
                <button
                  type="button"
                  disabled={runningId !== null}
                  onClick={() => void launch(attack.id)}
                  className="w-full rounded-[3px] border border-[#1c1917] bg-[#1c1917] py-2 font-mono-num text-xs font-semibold text-[#faf7f2] hover:bg-[#332e2a] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {isRunning
                    ? "Running Vector..."
                    : result
                      ? "Re-run Vector"
                      : "Execute Attack Vector"}
                </button>
              </div>
            </div>
          );
        })}
      </section>
    </div>
  );
}
