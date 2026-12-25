"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Footer } from "@/components/Footer";
import { Navbar } from "@/components/Navbar";
import {
  CITIES,
  CITY_CENTERS,
  DIETS,
  KNOWN_ALLERGENS,
  type City,
  type Diet,
} from "@/lib/domain/constants";

export default function SignupPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [diet, setDiet] = useState<Diet>("veg");
  const [city, setCity] = useState<City>("Bengaluru");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [customAllergen, setCustomAllergen] = useState("");
  const [budget, setBudget] = useState("500");
  const [addressText, setAddressText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  function toggleAllergen(item: string) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item]
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const extra = customAllergen
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const parsedBudget = budget.trim() ? Number(budget.trim()) : null;

    try {
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          password,
          diet,
          city,
          allergens: [...allergens, ...extra],
          budget: Number.isFinite(parsedBudget) ? parsedBudget : null,
          addressText: addressText.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Could not create account.");
        return;
      }
      router.push("/chat");
      router.refresh();
    } catch {
      setError("Network error while signing up. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#f4efe6]">
      <Navbar />
      <main className="flex-1 max-w-2xl w-full mx-auto px-4 sm:px-6 py-10 sm:py-12">
        <div className="rounded-[3px] border border-[#d6cec0] bg-[#faf7f2] p-6 sm:p-8">
          <p className="font-mono-num text-[11px] font-semibold uppercase tracking-wider text-[#575049]">
            New Safety Profile
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold text-[#1c1917]">
            Create your Twiggy Genie account
          </h1>
          <p className="mt-1 text-sm text-[#575049]">
            Your dietary rule and allergen exclusions apply across every search,
            cart mutation, and remote MCP tool call.
          </p>

          {error && (
            <div className="mt-4 rounded-[3px] border border-[#d9b2b2] bg-[#f2e2e2] px-3.5 py-2.5 text-xs font-medium text-[#9e2a2b]">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#1c1917]">
                  Email
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="mt-1.5 w-full rounded-[3px] border border-[#aca18f] bg-[#f4efe6] px-3.5 py-2.5 text-sm text-[#1c1917] focus:outline-none focus:border-[#b83a14] focus:bg-[#faf7f2]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#1c1917]">
                  Password
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 8 characters"
                  className="mt-1.5 w-full rounded-[3px] border border-[#aca18f] bg-[#f4efe6] px-3.5 py-2.5 text-sm text-[#1c1917] focus:outline-none focus:border-[#b83a14] focus:bg-[#faf7f2]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#1c1917]">
                  Diet Rule
                </label>
                <select
                  value={diet}
                  onChange={(e) => setDiet(e.target.value as Diet)}
                  className="mt-1.5 w-full rounded-[3px] border border-[#aca18f] bg-[#f4efe6] px-3.5 py-2.5 text-sm text-[#1c1917] focus:outline-none focus:border-[#b83a14]"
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

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#1c1917]">
                  City
                </label>
                <select
                  value={city}
                  onChange={(e) => setCity(e.target.value as City)}
                  className="mt-1.5 w-full rounded-[3px] border border-[#aca18f] bg-[#f4efe6] px-3.5 py-2.5 text-sm text-[#1c1917] focus:outline-none focus:border-[#b83a14]"
                >
                  {CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <span className="block text-xs font-semibold uppercase tracking-wider text-[#1c1917]">
                Allergens to Block
              </span>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {KNOWN_ALLERGENS.map((item) => {
                  const selected = allergens.includes(item);
                  return (
                    <button
                      key={item}
                      type="button"
                      onClick={() => toggleAllergen(item)}
                      className={`rounded-[2px] border px-3 py-1.5 font-mono-num text-xs font-semibold uppercase transition-colors cursor-pointer ${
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
              <input
                type="text"
                value={customAllergen}
                onChange={(e) => setCustomAllergen(e.target.value)}
                placeholder="Additional allergens (comma-separated, e.g. fish, nuts)"
                className="mt-2.5 w-full rounded-[3px] border border-[#aca18f] bg-[#f4efe6] px-3.5 py-2 text-xs text-[#1c1917] focus:outline-none focus:border-[#b83a14]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#1c1917]">
                  Default Budget (₹, optional)
                </label>
                <input
                  type="number"
                  min={50}
                  max={50000}
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  placeholder="500"
                  className="mt-1.5 w-full rounded-[3px] border border-[#aca18f] bg-[#f4efe6] px-3.5 py-2.5 text-sm font-mono-num text-[#1c1917] focus:outline-none focus:border-[#b83a14]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#1c1917]">
                  Delivery Address (optional)
                </label>
                <input
                  type="text"
                  value={addressText}
                  onChange={(e) => setAddressText(e.target.value)}
                  placeholder={CITY_CENTERS[city].addressText}
                  className="mt-1.5 w-full rounded-[3px] border border-[#aca18f] bg-[#f4efe6] px-3.5 py-2.5 text-sm text-[#1c1917] focus:outline-none focus:border-[#b83a14]"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-[3px] border border-[#962d0d] bg-[#b83a14] py-2.5 text-sm font-semibold text-[#faf7f2] hover:bg-[#962d0d] disabled:opacity-60 transition-colors cursor-pointer"
            >
              {loading ? "Creating account..." : "Create Account"}
            </button>
          </form>

          <p className="mt-5 pt-4 border-t border-[#d6cec0] text-xs text-[#575049]">
            Already registered?{" "}
            <Link
              href="/login"
              className="font-semibold text-[#b83a14] hover:underline"
            >
              Sign in or pick a demo persona
            </Link>
          </p>
        </div>
      </main>
      <Footer />
    </div>
  );
}
