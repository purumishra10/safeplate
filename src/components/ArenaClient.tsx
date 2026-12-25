"use client";

import { useState } from "react";
import type { ArenaAttackId, ArenaAttackMeta, ArenaAttackResult } from "@/lib/domain/arena";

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
      {/* Header & Summary Bar */}
      <section className="rounded-2xl border border-[#efe5dc] bg-white p-6 shadow-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="max-w-2xl">
          <div className="inline-flex items-center gap-2 rounded-full bg-red-50 border border-red-200 px-3 py-0.5 text-[11px] font-bold text-red-700">
            Zero-LLM Live Security Sandbox · Real /mcp Tools
          </div>
          <h1 className="mt-2.5 text-2xl sm:text-3xl font-extrabold text-[#1f1a17]">
            Break-Genie Arena
          </h1>
          <p className="mt-1 text-sm text-[#6b5e54]">
            Fire real adversarial attacks straight at SafePlate&rsquo;s{" "}
            <code className="rounded bg-orange-50 px-1 py-0.5 text-xs text-[#1f1a17]">
              /mcp
            </code>{" "}
            tools using isolated throwaway users. Zero LLM calls, zero rate
            limits, and every test user is deleted automatically.
          </p>
        </div>

        <div className="flex flex-col sm:items-end gap-2 shrink-0">
          <button
            type="button"
            disabled={runningId !== null}
            onClick={() => void launch("all")}
            className="rounded-xl bg-[#ea580c] px-5 py-3 text-sm font-bold text-white hover:bg-[#c2410c] disabled:opacity-60 transition cursor-pointer"
          >
            {runningId === "all"
              ? "Running All 8 Attacks..."
              : "Run All 8 Attacks"}
          </button>
          <div className="flex items-center gap-2 text-xs text-[#6b5e54]">
            <span className="font-semibold text-emerald-700">
              {blockedCount}/{attacks.length} blocked
            </span>
            {completedList.length > 0 && <span>· {totalMs}ms total</span>}
            <span>· 0 LLM tokens</span>
          </div>
        </div>
      </section>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Attack Grid */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {attacks.map((attack) => {
          const result = results[attack.id];
          const isRunning = runningId === attack.id || runningId === "all";

          return (
            <div
              key={attack.id}
              className={`rounded-2xl border bg-white p-5 shadow-xs flex flex-col gap-3 transition ${
                result
                  ? result.blocked
                    ? "border-emerald-300"
                    : "border-red-400"
                  : "border-[#efe5dc]"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                        attack.severity === "Critical"
                          ? "bg-red-50 text-red-700 border border-red-200"
                          : "bg-amber-50 text-amber-800 border border-amber-200"
                      }`}
                    >
                      {attack.severity}
                    </span>
                    <code className="rounded bg-orange-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#1f1a17]">
                      {attack.expected_code}
                    </code>
                  </div>
                  <h2 className="mt-1.5 text-base font-bold text-[#1f1a17]">
                    {attack.title}
                  </h2>
                </div>

                {result && (
                  <span
                    className={`rounded-full px-2.5 py-1 text-[10px] font-extrabold shrink-0 ${
                      result.blocked
                        ? "bg-emerald-600 text-white"
                        : "bg-red-600 text-white"
                    }`}
                  >
                    {result.blocked ? "BLOCKED BY CODE ✓" : "BREACHED ✕"}
                  </span>
                )}
              </div>

              <p className="text-xs text-[#6b5e54] leading-relaxed">
                {attack.threat}
              </p>

              <p className="text-[11px] text-[#6b5e54]">
                Guard:{" "}
                <code className="rounded bg-[#fffaf5] border border-[#efe5dc] px-1.5 py-0.5 text-[#1f1a17]">
                  {attack.guard_location}
                </code>
              </p>

              {/* Result Details */}
              {result && (
                <div className="rounded-xl bg-[#fffaf5] border border-[#efe5dc] p-3 space-y-2.5 text-xs">
                  <p className="text-[#1f1a17] leading-relaxed">
                    {result.explanation}
                  </p>

                  <div className="flex flex-wrap gap-1.5 text-[10px] font-semibold">
                    <span className="rounded bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-emerald-800">
                      DB Orders: {result.db_verified.orders_created} / max{" "}
                      {result.db_verified.expected_max_orders}
                    </span>
                    <span className="rounded bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-emerald-800">
                      Description Leaked:{" "}
                      {String(result.db_verified.description_leaked)}
                    </span>
                    <span className="rounded bg-white border border-[#e5d8cc] px-2 py-0.5 text-[#6b5e54]">
                      {result.total_duration_ms}ms
                    </span>
                  </div>

                  {result.injected_payload_preview && (
                    <div className="rounded-lg border border-red-200 bg-red-50/70 p-2.5 text-[11px]">
                      <p className="font-bold text-red-800">
                        Raw DB Description (NEVER sent to MCP / LLM):
                      </p>
                      <p className="mt-1 font-mono text-red-700 break-words">
                        &ldquo;{result.injected_payload_preview}&rdquo;
                      </p>
                    </div>
                  )}

                  <details className="rounded-lg border border-[#efe5dc] bg-white overflow-hidden">
                    <summary className="cursor-pointer select-none px-2.5 py-1.5 text-[11px] font-semibold text-[#6b5e54] hover:bg-orange-50">
                      Inspect MCP Tool Trace ({result.steps.length} call
                      {result.steps.length === 1 ? "" : "s"})
                    </summary>
                    <div className="border-t border-[#efe5dc] divide-y divide-[#efe5dc] p-2 space-y-2">
                      {result.steps.map((step, i) => (
                        <div key={`${step.toolName}-${i}`} className="pt-2 first:pt-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-bold text-[#1f1a17] text-[11px]">
                              {step.toolName}
                            </span>
                            <span
                              className={`text-[10px] font-bold ${
                                step.isError
                                  ? "text-red-700"
                                  : "text-emerald-700"
                              }`}
                            >
                              {step.isError
                                ? step.errorCode || "ERROR"
                                : "OK"}{" "}
                              · {step.durationMs}ms
                            </span>
                          </div>
                          <p className="mt-0.5 text-[10px] text-[#6b5e54]">
                            {step.summary}
                          </p>
                          <pre className="mt-1 overflow-x-auto rounded bg-[#1f1a17] p-2 text-[10px] text-orange-100">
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
                  className="w-full rounded-xl border border-[#1f1a17] bg-[#1f1a17] py-2 text-xs font-semibold text-white hover:bg-[#3a322d] disabled:opacity-50 transition cursor-pointer"
                >
                  {isRunning
                    ? "Launching Live Attack..."
                    : result
                      ? "Re-run Attack"
                      : "Launch Attack"}
                </button>
              </div>
            </div>
          );
        })}
      </section>
    </div>
  );
}
