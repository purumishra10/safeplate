import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { getUserProfile } from "@/lib/auth/service";
import { getSessionUserId } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

const GUARDRAILS = [
  {
    title: "Allergen & Diet Guard in Code",
    detail:
      "Every search, menu, cart mutation, preview, and checkout passes through deterministic domain rules — never prompt-only promises.",
  },
  {
    title: "Single-Use Confirmation Gate",
    detail:
      "Orders require a valid, unexpired confirmation ID from preview_order. Orders above ₹2,000 require explicit second-step confirmation.",
  },
  {
    title: "Prompt-Injection Isolation",
    detail:
      "Restaurant descriptions are stripped from all API/MCP payloads and excluded from search, keeping external and built-in LLMs safe.",
  },
  {
    title: "Remote MCP over Streamable HTTP",
    detail:
      "Connect Claude Desktop, Cursor, or MCP Inspector directly to /mcp with per-user Bearer authentication and typed Zod schemas.",
  },
];

export default async function HomePage() {
  let profile = null;
  try {
    const userId = await getSessionUserId();
    if (userId) {
      profile = await getUserProfile(userId);
    }
  } catch {
    // Allow landing page to render even before DB/env are configured
    profile = null;
  }

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar
        userEmail={profile ? profile.email : undefined}
        diet={profile?.diet}
        city={profile?.city}
      />

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-12 sm:py-16">
        <section className="max-w-3xl">
          <div className="inline-flex items-center gap-2 rounded-full bg-orange-100 text-orange-900 px-3.5 py-1 text-xs font-semibold">
            India AI Open · Round 2 · AI Engineer
          </div>

          <h1 className="mt-5 text-3xl sm:text-5xl font-extrabold tracking-tight text-[#1f1a17] leading-tight">
            Order food from any AI assistant,{" "}
            <span className="text-[#ea580c]">safely every time.</span>
          </h1>

          <p className="mt-4 text-base sm:text-lg text-[#6b5e54] leading-relaxed">
            Say{" "}
            <span className="font-medium text-[#1f1a17]">
              &ldquo;order something spicy under ₹300 that arrives in 30
              minutes, no peanuts, I&rsquo;m vegetarian&rdquo;
            </span>{" "}
            in Twiggy Genie or your favourite MCP client. SafePlate enforces
            your allergens, diet, budget, and explicit confirmation strictly in
            backend code.
          </p>

          <div className="mt-7 flex flex-wrap gap-3">
            {profile ? (
              <>
                <Link
                  href="/chat"
                  className="rounded-xl bg-[#ea580c] px-5 py-3 text-sm font-semibold text-white hover:bg-[#c2410c] transition"
                >
                  Open Twiggy Genie Chat →
                </Link>
                <Link
                  href="/orders"
                  className="rounded-xl border border-[#e5d8cc] bg-white px-5 py-3 text-sm font-semibold text-[#1f1a17] hover:bg-orange-50 transition"
                >
                  Track Orders
                </Link>
                <Link
                  href="/profile"
                  className="rounded-xl border border-[#e5d8cc] bg-white px-5 py-3 text-sm font-semibold text-[#1f1a17] hover:bg-orange-50 transition"
                >
                  Profile &amp; MCP
                </Link>
              </>
            ) : (
              <>
                <Link
                  href="/login"
                  className="rounded-xl bg-[#ea580c] px-5 py-3 text-sm font-semibold text-white hover:bg-[#c2410c] transition"
                >
                  Try Demo Login →
                </Link>
                <Link
                  href="/signup"
                  className="rounded-xl border border-[#e5d8cc] bg-white px-5 py-3 text-sm font-semibold text-[#1f1a17] hover:bg-orange-50 transition"
                >
                  Create Account
                </Link>
              </>
            )}
          </div>

          <div className="mt-6 flex flex-wrap gap-2 text-xs font-medium">
            <span className="rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 px-3 py-1">
              120 Restaurants · 6 Cities
            </span>
            <span className="rounded-full bg-amber-50 text-amber-900 border border-amber-200 px-3 py-1">
              3,000 Dishes · 7 Allergen Tags
            </span>
            <span className="rounded-full bg-sky-50 text-sky-900 border border-sky-200 px-3 py-1">
              8 Typed MCP Tools at /mcp
            </span>
          </div>
        </section>

        <section className="mt-12 grid grid-cols-1 sm:grid-cols-2 gap-4">
          {GUARDRAILS.map((item) => (
            <div
              key={item.title}
              className="rounded-2xl border border-[#efe5dc] bg-white p-5 shadow-xs"
            >
              <h2 className="font-semibold text-base text-[#1f1a17]">
                {item.title}
              </h2>
              <p className="mt-1.5 text-sm text-[#6b5e54] leading-relaxed">
                {item.detail}
              </p>
            </div>
          ))}
        </section>
      </main>

      <footer className="border-t border-[#efe5dc] bg-white/70 py-5">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#6b5e54]">
          <span>SafePlate · Twiggy Genie</span>
          <span>Endpoints: /mcp · /api/eval/token · /api/health</span>
        </div>
      </footer>
    </div>
  );
}
