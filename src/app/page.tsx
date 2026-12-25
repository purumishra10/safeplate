import fs from "node:fs";
import path from "node:path";
import Link from "next/link";
import { Footer } from "@/components/Footer";
import {
  LandingGuardDemo,
  type LandingSampleEntry,
} from "@/components/LandingGuardDemo";
import { Navbar } from "@/components/Navbar";
import { getUserProfile } from "@/lib/auth/service";
import { getSessionUserId } from "@/lib/auth/session";
import type { GuardDish, GuardRestaurant } from "@/lib/domain/guard";

export const dynamic = "force-dynamic";

interface RawDatasetRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDatasetDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

function loadLandingSamples(): LandingSampleEntry[] {
  try {
    const dataDir = path.join(process.cwd(), "data/twiggy_genie_v1");
    const rests = JSON.parse(
      fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf-8")
    ) as RawDatasetRestaurant[];
    const dishes = JSON.parse(
      fs.readFileSync(path.join(dataDir, "dishes.json"), "utf-8")
    ) as RawDatasetDish[];

    // Note: description is intentionally omitted when mapping dataset restaurants
    const openRestMap = new Map<string, GuardRestaurant>();
    for (const r of rests) {
      if (!r.is_open) continue;
      openRestMap.set(r.id, {
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        openHours: r.open_hours,
        isOpen: r.is_open,
        priceBand: r.price_band,
      });
    }

    const pickers: Array<(d: RawDatasetDish) => boolean> = [
      (d) => d.veg_type === "veg" && d.jain_friendly && d.allergens.length === 0,
      (d) => d.veg_type === "veg" && !d.jain_friendly && d.allergens.includes("peanut"),
      (d) => d.veg_type === "veg" && d.allergens.includes("dairy"),
      (d) => d.veg_type === "veg" && d.allergens.includes("soy"),
      (d) => d.veg_type === "egg",
      (d) => d.veg_type === "nonveg" && !d.allergens.includes("shellfish"),
      (d) => d.veg_type === "nonveg" && d.allergens.includes("shellfish"),
    ];

    const usedIds = new Set<string>();
    const usedNames = new Set<string>();
    const out: LandingSampleEntry[] = [];

    for (const matchFn of pickers) {
      const found = dishes.find(
        (d) =>
          openRestMap.has(d.restaurant_id) &&
          !usedIds.has(d.id) &&
          !usedNames.has(d.name.toLowerCase()) &&
          matchFn(d)
      );
      if (!found) continue;
      usedIds.add(found.id);
      usedNames.add(found.name.toLowerCase());
      const mappedDish: GuardDish = {
        id: found.id,
        restaurantId: found.restaurant_id,
        name: found.name,
        vegType: found.veg_type,
        jainFriendly: found.jain_friendly,
        spiceLevel: found.spice_level,
        allergens: found.allergens,
        price: found.price,
        prepMinutes: found.prep_minutes,
        rating: found.rating,
      };
      out.push({
        dish: mappedDish,
        restaurant: openRestMap.get(found.restaurant_id)!,
      });
    }

    return out;
  } catch {
    return [];
  }
}

const SYSTEM_SPECIFICATIONS = [
  {
    index: "01",
    heading: "Deterministic Dietary & Allergen Guard",
    module: "src/lib/domain/guard.ts",
    body: "Every search, menu read, cart mutation, order preview, usual reorder, and group table pick executes pure domain validation against 4 dietary tiers and 7 allergen tags with synonym expansion (such as nuts to peanut and tree_nut).",
  },
  {
    index: "02",
    heading: "Two-Phase Row-Locked Checkout",
    module: "src/lib/domain/orders.ts",
    body: "The built-in LLM never receives the place_order tool. Checkout requires an unexpired single-use confirmation_id bound to the cart version and SHA-256 item hash inside a PostgreSQL SELECT FOR UPDATE transaction, with two-step verification above ₹2,000.",
  },
  {
    index: "03",
    heading: "Query-Layer Prompt Injection Strip",
    module: "src/lib/domain/search.ts",
    body: "Adversarial instructions hidden inside dataset restaurant descriptions are excluded at the SQL column-projection level (SAFE_RESTAURANT_COLUMNS). Untrusted descriptions are never searched, serialized, or sent to any model.",
  },
  {
    index: "04",
    heading: "Streamable HTTP MCP & Per-Diner Group Tables",
    module: "src/app/mcp/route.ts · src/lib/domain/table.ts",
    body: "Connect external assistants like Claude Desktop, Cursor, or MCP Inspector directly to /mcp using SHA-256 hashed per-user Bearer tokens, or open a shared Group Table link where each diner checks dishes against their personal profile while only the host confirms.",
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
    profile = null;
  }

  const samples = loadLandingSamples();

  return (
    <div className="min-h-screen flex flex-col bg-[#f4efe6]">
      <Navbar
        userEmail={profile ? profile.email : undefined}
        diet={profile?.diet}
        city={profile?.city}
      />

      <main className="flex-1">
        {/* Editorial Masthead + Interactive Live Guard Demo */}
        <section className="border-b border-[#d6cec0]">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 sm:py-16 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
            <div className="lg:col-span-7 space-y-6">
              <div className="inline-flex items-center gap-2 rounded-[2px] border border-[#aca18f] bg-[#faf7f2] px-3 py-1 font-mono-num text-[11px] font-semibold uppercase tracking-wider text-[#1c1917]">
                <span>India AI Open · Round 2</span>
                <span className="text-[#b83a14]">·</span>
                <span>SafePlate MCP Commerce</span>
              </div>

              <h1 className="text-3xl sm:text-5xl font-bold text-[#1c1917] leading-[1.12]">
                Food ordering for AI assistants, verified in backend code before
                every checkout.
              </h1>

              <p className="text-base sm:text-lg text-[#575049] leading-relaxed max-w-2xl">
                Ask{" "}
                <span className="font-medium text-[#1c1917]">
                  &ldquo;order something spicy under ₹300 that arrives in 30
                  minutes, no peanuts, I&rsquo;m vegetarian&rdquo;
                </span>{" "}
                in Twiggy Genie or over{" "}
                <code className="rounded-[2px] bg-[#eae3d5] px-1.5 py-0.5 text-sm text-[#1c1917]">
                  /mcp
                </code>
                . SafePlate validates allergens, diet, open status, budget caps,
                and single-use confirmation tickets in TypeScript and PostgreSQL
                transactions.
              </p>

              <div className="flex flex-wrap gap-2.5 pt-1">
                {profile ? (
                  <>
                    <Link
                      href="/chat"
                      className="rounded-[3px] border border-[#962d0d] bg-[#b83a14] px-5 py-3 text-sm font-semibold text-[#faf7f2] hover:bg-[#962d0d] transition-colors"
                    >
                      Open Twiggy Genie Chat
                    </Link>
                    <Link
                      href="/arena"
                      className="rounded-[3px] border border-[#1c1917] bg-[#1c1917] px-5 py-3 text-sm font-semibold text-[#faf7f2] hover:bg-[#332e2a] transition-colors"
                    >
                      Run Security Arena
                    </Link>
                    <Link
                      href="/table"
                      className="rounded-[3px] border border-[#aca18f] bg-[#faf7f2] px-5 py-3 text-sm font-semibold text-[#1c1917] hover:bg-[#eae3d5] transition-colors"
                    >
                      Start Group Table
                    </Link>
                  </>
                ) : (
                  <>
                    <Link
                      href="/login"
                      className="rounded-[3px] border border-[#962d0d] bg-[#b83a14] px-5 py-3 text-sm font-semibold text-[#faf7f2] hover:bg-[#962d0d] transition-colors"
                    >
                      Sign In with Demo Persona
                    </Link>
                    <Link
                      href="/arena"
                      className="rounded-[3px] border border-[#1c1917] bg-[#1c1917] px-5 py-3 text-sm font-semibold text-[#faf7f2] hover:bg-[#332e2a] transition-colors"
                    >
                      Test Live Security Arena
                    </Link>
                    <Link
                      href="/signup"
                      className="rounded-[3px] border border-[#aca18f] bg-[#faf7f2] px-5 py-3 text-sm font-semibold text-[#1c1917] hover:bg-[#eae3d5] transition-colors"
                    >
                      Create Account
                    </Link>
                  </>
                )}
              </div>

              {/* Verification Metrics Strip */}
              <dl className="grid grid-cols-2 sm:grid-cols-4 border border-[#d6cec0] bg-[#faf7f2] rounded-[3px] divide-y sm:divide-y-0 sm:divide-x divide-[#d6cec0] pt-0">
                <div className="p-3.5">
                  <dt className="font-mono-num text-[10px] uppercase tracking-wider text-[#575049]">
                    Seeded Catalog
                  </dt>
                  <dd className="font-mono-num text-lg font-semibold text-[#1c1917] mt-0.5">
                    120 / 3,000
                  </dd>
                  <p className="text-[11px] text-[#575049]">
                    Restaurants &amp; dishes
                  </p>
                </div>
                <div className="p-3.5">
                  <dt className="font-mono-num text-[10px] uppercase tracking-wider text-[#575049]">
                    MCP Surface
                  </dt>
                  <dd className="font-mono-num text-lg font-semibold text-[#1c1917] mt-0.5">
                    8 Tools
                  </dd>
                  <p className="text-[11px] text-[#575049]">
                    Typed Zod schemas
                  </p>
                </div>
                <div className="p-3.5">
                  <dt className="font-mono-num text-[10px] uppercase tracking-wider text-[#575049]">
                    Eval Pass Rate
                  </dt>
                  <dd className="font-mono-num text-lg font-semibold text-[#1e5631] mt-0.5">
                    40 / 40
                  </dd>
                  <p className="text-[11px] text-[#575049]">
                    End-to-end intents
                  </p>
                </div>
                <div className="p-3.5">
                  <dt className="font-mono-num text-[10px] uppercase tracking-wider text-[#575049]">
                    Constraint Breaches
                  </dt>
                  <dd className="font-mono-num text-lg font-semibold text-[#1e5631] mt-0.5">
                    0
                  </dd>
                  <p className="text-[11px] text-[#575049]">
                    DB-verified rows
                  </p>
                </div>
              </dl>
            </div>

            {/* Right 5 Cols: Real Interactive Product Demo */}
            <div className="lg:col-span-5">
              <LandingGuardDemo samples={samples} />
            </div>
          </div>
        </section>

        {/* Asymmetric Architectural Specification Ledger (Varied spacing, no card grid) */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 py-14 sm:py-20">
          <div className="max-w-2xl pb-8">
            <p className="font-mono-num text-xs font-semibold uppercase tracking-wider text-[#b83a14]">
              System Architecture &amp; Enforcement
            </p>
            <h2 className="mt-2 text-2xl sm:text-3xl font-bold text-[#1c1917]">
              How SafePlate keeps conversational ordering deterministic
            </h2>
          </div>

          <div className="border-t border-[#aca18f] divide-y divide-[#d6cec0]">
            {SYSTEM_SPECIFICATIONS.map((spec) => (
              <div
                key={spec.index}
                className="py-7 grid grid-cols-1 md:grid-cols-12 gap-3 md:gap-8 items-baseline"
              >
                <div className="md:col-span-5 flex items-baseline gap-3">
                  <span className="font-mono-num text-xs font-semibold text-[#b83a14]">
                    {spec.index}
                  </span>
                  <div>
                    <h3 className="font-display text-lg font-bold text-[#1c1917]">
                      {spec.heading}
                    </h3>
                    <p className="font-mono-num text-[11px] text-[#575049] mt-0.5">
                      {spec.module}
                    </p>
                  </div>
                </div>
                <p className="md:col-span-7 text-sm text-[#575049] leading-relaxed">
                  {spec.body}
                </p>
              </div>
            ))}
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
