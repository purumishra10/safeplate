import Link from "next/link";
import { SafePlateMark } from "./BrandMarks";

export function Footer() {
  return (
    <footer className="border-t border-[#d6cec0] bg-[#faf7f2] mt-auto">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-6 pb-6 border-b border-[#d6cec0]">
          <div className="sm:col-span-5 space-y-2">
            <div className="flex items-center gap-2.5">
              <SafePlateMark className="h-6 w-6" />
              <span className="font-display font-bold text-base text-[#1c1917]">
                Twiggy Genie
              </span>
              <span className="font-mono-num text-[11px] uppercase tracking-wider text-[#575049]">
                SafePlate
              </span>
            </div>
            <p className="text-xs text-[#575049] leading-relaxed max-w-sm">
              Deterministic dietary, allergen, budget, and transactional
              checkout enforcement over web chat and Streamable HTTP MCP.
            </p>
          </div>

          <div className="sm:col-span-4 space-y-1.5">
            <p className="font-mono-num text-[11px] font-semibold uppercase tracking-wider text-[#1c1917]">
              Protocol &amp; Routes
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#575049]">
              <Link href="/chat" className="hover:text-[#b83a14] underline-offset-4 hover:underline">
                Genie Chat
              </Link>
              <Link href="/arena" className="hover:text-[#b83a14] underline-offset-4 hover:underline">
                Security Arena
              </Link>
              <Link href="/table" className="hover:text-[#b83a14] underline-offset-4 hover:underline">
                Group Table
              </Link>
              <Link href="/orders" className="hover:text-[#b83a14] underline-offset-4 hover:underline">
                Orders
              </Link>
              <Link href="/profile" className="hover:text-[#b83a14] underline-offset-4 hover:underline">
                Profile &amp; MCP
              </Link>
            </div>
            <p className="font-mono-num text-[11px] text-[#575049] pt-1">
              /mcp · /api/eval/token · /api/health
            </p>
          </div>

          <div className="sm:col-span-3 space-y-1.5">
            <p className="font-mono-num text-[11px] font-semibold uppercase tracking-wider text-[#1c1917]">
              Legal &amp; Safety Scope
            </p>
            <div className="flex flex-col gap-1 text-xs text-[#575049]">
              <Link href="/terms" className="hover:text-[#b83a14] underline-offset-4 hover:underline">
                Terms of Service
              </Link>
              <Link href="/privacy" className="hover:text-[#b83a14] underline-offset-4 hover:underline">
                Privacy Policy
              </Link>
            </div>
          </div>
        </div>

        <div className="pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-[#575049]">
          <span>SafePlate · Built for India AI Open (Round 2, AI Engineer)</span>
          <span className="font-mono-num">
            120 Restaurants · 3,000 Dishes · 8 Typed MCP Tools
          </span>
        </div>
      </div>
    </footer>
  );
}
