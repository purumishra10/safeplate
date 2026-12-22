"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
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
      router.push("/profile");
      router.refresh();
    } catch {
      setError("Network error while signing up. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <main className="flex-1 max-w-xl w-full mx-auto px-4 py-10">
        <div className="rounded-2xl border border-[#efe5dc] bg-white p-6 sm:p-8 shadow-xs">
          <h1 className="text-2xl font-bold text-[#1f1a17]">
            Create your Twiggy Genie account
          </h1>
          <p className="mt-1 text-sm text-[#6b5e54]">
            Your diet and allergens are enforced strictly in backend code on
            every search, cart edit, and MCP order.
          </p>

          {error && (
            <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-5">
            <div>
              <label className="block text-sm font-medium text-[#1f1a17]">
                Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="mt-1.5 w-full rounded-xl border border-[#e5d8cc] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#ea580c]"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-[#1f1a17]">
                Password
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 characters"
                className="mt-1.5 w-full rounded-xl border border-[#e5d8cc] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#ea580c]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-[#1f1a17]">
                  Diet
                </label>
                <select
                  value={diet}
                  onChange={(e) => setDiet(e.target.value as Diet)}
                  className="mt-1.5 w-full rounded-xl border border-[#e5d8cc] bg-white px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#ea580c]"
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
                <label className="block text-sm font-medium text-[#1f1a17]">
                  City
                </label>
                <select
                  value={city}
                  onChange={(e) => setCity(e.target.value as City)}
                  className="mt-1.5 w-full rounded-xl border border-[#e5d8cc] bg-white px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#ea580c]"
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
              <span className="block text-sm font-medium text-[#1f1a17]">
                Allergens to strictly block
              </span>
              <div className="mt-2 flex flex-wrap gap-2">
                {KNOWN_ALLERGENS.map((item) => {
                  const selected = allergens.includes(item);
                  return (
                    <button
                      key={item}
                      type="button"
                      onClick={() => toggleAllergen(item)}
                      className={`rounded-full px-3 py-1.5 text-xs font-semibold border transition cursor-pointer ${
                        selected
                          ? "bg-red-600 text-white border-red-600"
                          : "bg-orange-50/50 text-[#1f1a17] border-[#e5d8cc] hover:bg-orange-100"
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
                placeholder="Optional extra allergens (e.g. fish, nuts)"
                className="mt-2.5 w-full rounded-xl border border-[#e5d8cc] px-3.5 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#ea580c]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-[#1f1a17]">
                  Default Budget (₹, optional)
                </label>
                <input
                  type="number"
                  min={50}
                  max={50000}
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  placeholder="500"
                  className="mt-1.5 w-full rounded-xl border border-[#e5d8cc] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#ea580c]"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-[#1f1a17]">
                  Delivery Address (optional)
                </label>
                <input
                  type="text"
                  value={addressText}
                  onChange={(e) => setAddressText(e.target.value)}
                  placeholder={CITY_CENTERS[city].addressText}
                  className="mt-1.5 w-full rounded-xl border border-[#e5d8cc] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#ea580c]"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-[#ea580c] py-3 text-sm font-semibold text-white hover:bg-[#c2410c] disabled:opacity-60 transition cursor-pointer"
            >
              {loading ? "Creating account..." : "Create Account"}
            </button>
          </form>

          <p className="mt-5 text-center text-sm text-[#6b5e54]">
            Already have an account?{" "}
            <Link
              href="/login"
              className="font-semibold text-[#ea580c] hover:underline"
            >
              Log in or try a demo persona
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}
