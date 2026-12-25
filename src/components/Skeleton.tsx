import React from "react";

export function SkeletonBlock({ className = "h-4 w-full" }: { className?: string }) {
  return <div className={`sp-skeleton ${className}`} aria-hidden="true" />;
}

export function MenuRowSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="divide-y divide-[#d6cec0]" role="status" aria-label="Loading menu">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="py-3.5 flex items-center justify-between gap-4">
          <div className="space-y-2 flex-1">
            <SkeletonBlock className="h-4 w-48" />
            <SkeletonBlock className="h-3 w-64" />
          </div>
          <SkeletonBlock className="h-8 w-20" />
        </div>
      ))}
    </div>
  );
}

export function AttackCardSkeleton() {
  return (
    <div
      className="rounded-[3px] border border-[#d6cec0] bg-[#f4efe6] p-3.5 space-y-2.5"
      role="status"
      aria-label="Executing MCP attack"
    >
      <SkeletonBlock className="h-3.5 w-3/4" />
      <SkeletonBlock className="h-3 w-1/2" />
      <div className="flex gap-2 pt-1">
        <SkeletonBlock className="h-5 w-24" />
        <SkeletonBlock className="h-5 w-28" />
      </div>
    </div>
  );
}

export function PageShellSkeleton({ title = "Loading view" }: { title?: string }) {
  return (
    <div
      className="min-h-screen flex flex-col bg-[#f4efe6]"
      role="status"
      aria-label={title}
    >
      <div className="h-15 border-b border-[#d6cec0] bg-[#faf7f2] px-6 flex items-center justify-between">
        <SkeletonBlock className="h-6 w-40" />
        <div className="flex gap-2">
          <SkeletonBlock className="h-8 w-16" />
          <SkeletonBlock className="h-8 w-20" />
        </div>
      </div>
      <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 space-y-5">
        <SkeletonBlock className="h-8 w-64" />
        <SkeletonBlock className="h-4 w-96 max-w-full" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 pt-2">
          <div className="md:col-span-2 rounded-[3px] border border-[#d6cec0] bg-[#faf7f2] p-5 space-y-3">
            <SkeletonBlock className="h-5 w-44" />
            <SkeletonBlock className="h-24 w-full" />
            <SkeletonBlock className="h-24 w-full" />
          </div>
          <div className="rounded-[3px] border border-[#d6cec0] bg-[#faf7f2] p-5 space-y-3">
            <SkeletonBlock className="h-5 w-32" />
            <SkeletonBlock className="h-16 w-full" />
            <SkeletonBlock className="h-10 w-full" />
          </div>
        </div>
      </div>
    </div>
  );
}
